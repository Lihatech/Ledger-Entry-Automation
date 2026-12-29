import os
from django.apps import AppConfig


class DashboardConfig(AppConfig):
    name = 'apps.dashboard'

    def ready(self):
        server_sw = os.environ.get('SERVER_SOFTWARE', '')
        is_daphne = server_sw.lower().startswith('daphne')
        is_dev_main = os.environ.get('RUN_MAIN') == 'true'

        if is_daphne or is_dev_main:
            try:
                from .backup_service import start_backup_scheduler
                start_backup_scheduler()
            except Exception as e:
                print(f"Failed to start daily backup scheduler: {e}")
