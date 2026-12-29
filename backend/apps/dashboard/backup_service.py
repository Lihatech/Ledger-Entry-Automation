import datetime
import gzip
import logging
import os
import shutil
import subprocess
import tempfile
import threading

import boto3
from botocore.config import Config
from django.core.cache import cache
from django.core.management import call_command

logger = logging.getLogger(__name__)

_scheduler_lock = threading.Lock()
_scheduler_started = False


def _is_truthy(val: str | None) -> bool:
    return (val or "").strip().lower() in {"1", "true", "yes", "on"}


def _get_s3_client():
    endpoint_url = os.environ.get("BACKUP_ENDPOINT_URL")
    access_key = os.environ.get("BACKUP_ACCESS_KEY_ID")
    secret_key = os.environ.get("BACKUP_SECRET_ACCESS_KEY")
    region = os.environ.get("BACKUP_REGION", "auto")

    if not all([endpoint_url, access_key, secret_key]):
        raise RuntimeError(
            "Missing backup S3 credentials (BACKUP_ENDPOINT_URL, BACKUP_ACCESS_KEY_ID, BACKUP_SECRET_ACCESS_KEY)."
        )

    return boto3.client(
        "s3",
        endpoint_url=endpoint_url,
        aws_access_key_id=access_key,
        aws_secret_access_key=secret_key,
        region_name=region,
        config=Config(s3={"addressing_style": "path"}),
    )


def _create_dump_file(tmpdir: str, timestamp: str) -> tuple[str, str, str]:
    """Create a compressed DB dump via pg_dump if available, else Django dumpdata (.json.gz)."""
    database_url = os.environ.get("DATABASE_URL")
    pg_dump_bin = shutil.which("pg_dump")

    if pg_dump_bin and database_url:
        filename = f"ledger-backup-{timestamp}.dump"
        dump_path = os.path.join(tmpdir, filename)
        proc = subprocess.run(
            [
                pg_dump_bin,
                "--dbname",
                database_url,
                "--format=custom",
                "--compress=9",
                "--no-owner",
                "--no-acl",
                "--file",
                dump_path,
            ],
            capture_output=True,
            text=True,
        )
        if proc.returncode == 0:
            return dump_path, filename, "pg_dump"
        logger.warning("pg_dump failed (exit %s), falling back to Django dumpdata: %s", proc.returncode, proc.stderr)

    filename = f"ledger-backup-{timestamp}.json.gz"
    dump_path = os.path.join(tmpdir, filename)
    with gzip.open(dump_path, "wt", encoding="utf-8") as gz_file:
        call_command(
            "dumpdata",
            "--natural-foreign",
            "--natural-primary",
            "--exclude",
            "contenttypes",
            "--exclude",
            "auth.permission",
            stdout=gz_file,
        )
    return dump_path, filename, "dumpdata"


def run_backup(force: bool = False) -> dict:
    """Run a database backup and upload it to the configured Railway backup bucket."""
    bucket_name = os.environ.get("BACKUP_BUCKET_NAME")
    if not bucket_name:
        raise RuntimeError("BACKUP_BUCKET_NAME is not configured.")

    now = datetime.datetime.now(datetime.timezone.utc)
    date_folder = now.strftime("%Y-%m-%d")
    done_key = f"ledger:backup:done:{date_folder}"
    lock_key = "ledger:backup:running"

    if not force and cache.get(done_key):
        return {"status": "skipped", "reason": "already_backed_up_today", "date": date_folder}

    if not cache.add(lock_key, "1", timeout=1800):
        return {"status": "skipped", "reason": "backup_already_running", "date": date_folder}

    try:
        retention_days = int(os.environ.get("BACKUP_RETENTION_DAYS", "30"))
        prefix = os.environ.get("BACKUP_PREFIX", "postgres-backups").strip("/")
        timestamp = now.strftime("%Y%m%d-%H%M%S")

        s3 = _get_s3_client()

        with tempfile.TemporaryDirectory() as tmpdir:
            dump_path, filename, method = _create_dump_file(tmpdir, timestamp)
            object_key = f"{prefix}/{date_folder}/{filename}"
            size_bytes = os.path.getsize(dump_path)

            logger.info("Uploading %s backup (%d bytes) to s3://%s/%s", method, size_bytes, bucket_name, object_key)
            s3.upload_file(dump_path, bucket_name, object_key)

        pruned_count = 0
        if retention_days > 0:
            cutoff = now - datetime.timedelta(days=retention_days)
            paginator = s3.get_paginator("list_objects_v2")
            to_delete = []
            for page in paginator.paginate(Bucket=bucket_name, Prefix=f"{prefix}/"):
                for obj in page.get("Contents", []):
                    if obj["LastModified"] < cutoff:
                        to_delete.append({"Key": obj["Key"]})

            for i in range(0, len(to_delete), 1000):
                batch = to_delete[i : i + 1000]
                s3.delete_objects(Bucket=bucket_name, Delete={"Objects": batch})
            pruned_count = len(to_delete)

        cache.set(done_key, object_key, timeout=86400)
        logger.info("Backup complete: %s (pruned %d expired objects)", object_key, pruned_count)
        return {
            "status": "ok",
            "method": method,
            "bucket": bucket_name,
            "key": object_key,
            "size_bytes": size_bytes,
            "pruned": pruned_count,
        }
    finally:
        cache.delete(lock_key)


class DailyBackupThread(threading.Thread):
    """Daemon thread that triggers one daily backup at or after BACKUP_HOUR_UTC."""

    def __init__(self):
        super().__init__(daemon=True, name="daily-backup-scheduler")
        self.last_run_date: str | None = None

    def run(self):
        target_hour = int(os.environ.get("BACKUP_HOUR_UTC", "2"))
        logger.info("Daily backup scheduler started (target UTC hour: %02d:00).", target_hour)

        while True:
            try:
                now = datetime.datetime.now(datetime.timezone.utc)
                today = now.strftime("%Y-%m-%d")

                if now.hour >= target_hour and self.last_run_date != today:
                    result = run_backup(force=False)
                    if result.get("status") in {"ok", "skipped"} and result.get("reason") != "backup_already_running":
                        self.last_run_date = today
            except Exception:
                logger.exception("Daily backup scheduler iteration failed.")

            time_to_sleep = 300
            threading.Event().wait(time_to_sleep)


def start_backup_scheduler():
    global _scheduler_started
    if not _is_truthy(os.environ.get("BACKUP_ENABLED")):
        return
    if not os.environ.get("BACKUP_BUCKET_NAME"):
        logger.warning("BACKUP_ENABLED is true but BACKUP_BUCKET_NAME is unset; scheduler not started.")
        return

    with _scheduler_lock:
        if _scheduler_started:
            return
        _scheduler_started = True
        DailyBackupThread().start()
