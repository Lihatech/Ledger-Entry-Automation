from django.core.management.base import BaseCommand

from apps.dashboard.backup_service import run_backup


class Command(BaseCommand):
    help = "Run database backup and upload to the configured Railway backup S3 bucket."

    def add_arguments(self, parser):
        parser.add_argument(
            "--force",
            action="store_true",
            help="Run backup even if a backup was already recorded for today.",
        )

    def handle(self, *args, **options):
        result = run_backup(force=options["force"])
        self.stdout.write(str(result))
