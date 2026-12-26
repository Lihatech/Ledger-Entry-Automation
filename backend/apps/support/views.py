import json
import os
from urllib.parse import urlparse

from rest_framework import generics, permissions, serializers, status
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework.parsers import MultiPartParser, FormParser
from django.core.mail import EmailMessage
from django.conf import settings
from .models import BugReport
from .serializers import BugReportSerializer
from apps.users.permissions import HasAccess
from common.file_storage import save_uploaded_file, stored_file_url
from PIL import Image, UnidentifiedImageError
import logging

logger = logging.getLogger(__name__)


def _mobile_releases_client():
    import boto3
    from botocore.config import Config
    # Mobile releases use the same private AWS S3 bucket/IAM role as media
    # storage in production. Dedicated MOBILE_RELEASES_* variables remain
    # supported for deployments using a separate bucket or S3-compatible
    # provider, but they are not required on the EC2 backend.
    endpoint = (
        os.environ.get('MOBILE_RELEASES_ENDPOINT')
        or os.environ.get('AWS_S3_ENDPOINT_URL')
        or ''
    ).strip()
    endpoint_host = urlparse(endpoint).hostname or ''
    is_aws_s3 = endpoint_host.endswith('.amazonaws.com')
    region = (
        os.environ.get('MOBILE_RELEASES_REGION')
        or os.environ.get('AWS_S3_REGION_NAME')
        or 'ap-south-1'
    ).strip()
    if is_aws_s3:
        region = region if region and region != 'auto' else 'ap-south-1'
        endpoint_url = None
    else:
        region = region or 'auto'
        endpoint_url = endpoint or None

    client_kwargs = {
        'endpoint_url': endpoint_url,
        'region_name': region,
        'config': Config(
            signature_version='s3v4',
            s3={'addressing_style': os.environ.get('MOBILE_RELEASES_ADDRESSING_STYLE', 'path')},
        ),
    }
    access_key = os.environ.get('MOBILE_RELEASES_ACCESS_KEY_ID') or os.environ.get('AWS_ACCESS_KEY_ID')
    secret_key = os.environ.get('MOBILE_RELEASES_SECRET_ACCESS_KEY') or os.environ.get('AWS_SECRET_ACCESS_KEY')
    if access_key and secret_key:
        client_kwargs.update(
            aws_access_key_id=access_key,
            aws_secret_access_key=secret_key,
        )
    # When no keys are supplied, boto3 uses the EC2 instance IAM role.
    return boto3.client('s3', **client_kwargs)


class MobileUpdateView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        try:
            installed_version = int(request.query_params.get('version_code', 0))
        except (TypeError, ValueError):
            return Response(
                {'detail': 'version_code must be an integer.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        bucket = (
            os.environ.get('MOBILE_RELEASES_BUCKET')
            or os.environ.get('AWS_STORAGE_BUCKET_NAME')
        )
        if not bucket:
            return Response(
                {'detail': 'Mobile releases are not configured.'},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

        try:
            client = _mobile_releases_client()
            manifest_object = client.get_object(
                Bucket=bucket,
                Key='android/latest.json',
            )
            manifest = json.loads(manifest_object['Body'].read())
            latest_version = int(manifest['versionCode'])
            object_key = manifest['objectKey']

            if not isinstance(object_key, str) or not object_key.startswith('android/'):
                raise ValueError('Invalid Android release object key')

            if latest_version <= installed_version:
                return Response({'updateAvailable': False})

            download_url = client.generate_presigned_url(
                'get_object',
                Params={'Bucket': bucket, 'Key': object_key},
                ExpiresIn=900,
            )
            return Response({
                'updateAvailable': True,
                'mandatory': bool(manifest.get('mandatory', False)),
                'versionCode': latest_version,
                'versionName': str(manifest['versionName']),
                'releaseNotes': str(manifest.get('releaseNotes', '')),
                'downloadUrl': download_url,
                'sha256': str(manifest['sha256']),
            })
        except Exception:
            logger.exception('Unable to read the latest mobile release')
            return Response(
                {'detail': 'Unable to check for an app update.'},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

class BugReportListCreateView(generics.ListCreateAPIView):
    serializer_class = BugReportSerializer
    parser_classes = (MultiPartParser, FormParser)

    def get_permissions(self):
        if self.request.method == 'POST':
            return [HasAccess('support.create')]
        return [HasAccess('support.manage')]

    def get_queryset(self):
        return BugReport.objects.all()

    def perform_create(self, serializer):
        # Store screenshots in the configured private media storage (S3 in
        # production, filesystem in development).
        screenshot_url = None
        screenshot_public_id = None
        screenshot_file = self.request.FILES.get('screenshot')

        if screenshot_file:
            try:
                if screenshot_file.size <= 0 or screenshot_file.size > 5 * 1024 * 1024:
                    raise ValueError('Screenshot must be larger than 0 bytes and no larger than 5 MB.')
                image = Image.open(screenshot_file)
                image.verify()
                screenshot_file.seek(0)
            except (Image.DecompressionBombError, UnidentifiedImageError, OSError, ValueError) as e:
                raise serializers.ValidationError({'screenshot': str(e)})

            try:
                stored = save_uploaded_file(screenshot_file, 'bug_reports/screenshots')
                screenshot_public_id = stored.key
                logger.info('Bug report screenshot stored: %s', screenshot_public_id)
            except Exception:
                logger.exception('Screenshot storage failed; saving bug report without screenshot.')

        bug_report = serializer.save(
            user=self.request.user,
            screenshot_url=screenshot_url,
            screenshot_public_id=screenshot_public_id,
        )
        # Email links remain valid for one day. Dashboard/API requests generate
        # a fresh short-lived URL each time.
        screenshot_delivery_url = stored_file_url(
            bug_report.screenshot_public_id,
            bug_report.screenshot_url,
            expires=86400,
        )

        from django.utils.html import escape

        # ── Send email notification ───────────────────────────────────
        try:
            target_email = getattr(settings, 'SUPPORT_EMAIL', 'admin@example.com')

            safe_username = escape(bug_report.user.username)
            safe_email = escape(bug_report.user.email)
            safe_message = escape(bug_report.message)

            subject = f"New Bug Report: #{bug_report.id} from {safe_username}"
            html_content = f"""
            <html>
                <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
                    <div style="background-color: #f8f9fa; border-radius: 8px; padding: 20px; border: 1px solid #e9ecef;">
                        <h2 style="color: #dc3545; margin-top: 0; border-bottom: 2px solid #dc3545; padding-bottom: 10px;">New Bug Report </h2>

                        <div style="margin-bottom: 20px;">
                            <p style="margin: 0 0 10px 0;"><strong>Report ID:</strong> #{bug_report.id}</p>
                            <p style="margin: 0 0 10px 0;"><strong>User:</strong> {safe_username} ({safe_email})</p>
                            <p style="margin: 0 0 10px 0;"><strong>Status:</strong> <span style="background-color: #ffc107; color: #000; padding: 3px 8px; border-radius: 4px; font-size: 12px; font-weight: bold;">{bug_report.get_status_display()}</span></p>
                        </div>

                        <div style="background-color: #ffffff; padding: 15px; border-radius: 6px; border: 1px solid #dee2e6; margin-bottom: 20px;">
                            <h3 style="margin-top: 0; color: #495057; font-size: 16px;">Issue Description:</h3>
                            <p style="white-space: pre-wrap; margin-bottom: 0;">{safe_message}</p>
                        </div>

                        {f'<p><strong>Screenshot:</strong> <a href="{screenshot_delivery_url}">View Screenshot</a></p>' if screenshot_delivery_url else ''}

                        <p style="font-size: 14px; color: #6c757d; margin-bottom: 0;">Please check the admin dashboard for more details.</p>
                    </div>
                </body>
            </html>
            """

            body = f"""
A new bug/issue has been reported.

User: {bug_report.user.username} ({bug_report.user.email})
Status: {bug_report.get_status_display()}
Message:
{bug_report.message}
{f"Screenshot: {screenshot_delivery_url}" if screenshot_delivery_url else ""}

Please check the admin dashboard for more details.
"""

            from django.core.mail import EmailMultiAlternatives
            import threading

            email = EmailMultiAlternatives(
                subject=subject,
                body=body,
                from_email=settings.DEFAULT_FROM_EMAIL,
                to=[target_email],
            )
            email.attach_alternative(html_content, "text/html")
            threading.Thread(target=lambda: email.send(fail_silently=True), daemon=True).start()

        except Exception:
            # The report is the source of truth. Notification delivery is
            # best-effort and must not make a successfully saved report fail.
            logger.exception("Failed to send bug report email for report %s", bug_report.id)



