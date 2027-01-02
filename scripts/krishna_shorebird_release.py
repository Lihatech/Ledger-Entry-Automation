"""Select a safe Krishna Shorebird release/patch and record its APK baseline."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError
from publish_mobile_release import mobile_version

STATE_KEY = 'android/krishna-shorebird.json'
API = 'https://backend-production-5bb13104.up.railway.app/api'


def client():
    return boto3.client('s3', endpoint_url=os.environ['MOBILE_RELEASES_ENDPOINT'],
        region_name=os.environ.get('MOBILE_RELEASES_REGION', 'auto'),
        aws_access_key_id=os.environ['MOBILE_RELEASES_ACCESS_KEY_ID'],
        aws_secret_access_key=os.environ['MOBILE_RELEASES_SECRET_ACCESS_KEY'],
        config=Config(signature_version='s3v4', s3={'addressing_style': 'path'}))


def native_hash():
    paths = ['mobile/android', 'mobile/pubspec.yaml', 'mobile/pubspec.lock',
             'mobile/assets', 'mobile/shorebird.krishna.yaml',
             '.github/workflows/publish-mobile-krishna.yml']
    tree = subprocess.check_output(['git', 'ls-tree', '-r', 'HEAD', '--', *paths])
    return hashlib.sha256(tree + API.encode()).hexdigest()


def main():
    c = client()
    bucket = os.environ['MOBILE_RELEASES_BUCKET']
    if sys.argv[1] == 'plan':
        state = {}
        try:
            state = json.loads(c.get_object(Bucket=bucket, Key=STATE_KEY)['Body'].read())
        except ClientError as error:
            if error.response['Error']['Code'] not in ('NoSuchKey', '404'):
                raise
        digest = native_hash()
        release = (os.environ.get('FORCE_RELEASE') == 'true' or
                   state.get('nativeHash') != digest or not state.get('releaseVersion'))
        code = 400000 + int(os.environ['GITHUB_RUN_NUMBER'])
        version, _ = mobile_version(Path('mobile/pubspec.yaml'))
        plan = {'mode': 'release' if release else 'patch', 'nativeHash': digest,
                'code': str(code), 'releaseVersion': f'{version}+{code}' if release else state['releaseVersion']}
        Path('.krishna-release-plan.json').write_text(json.dumps(plan))
        with open(os.environ['GITHUB_OUTPUT'], 'a') as output:
            for key in ('mode', 'code', 'releaseVersion'):
                output.write(f'{key}={plan[key]}\n')
        print('Selected', plan['mode'], plan['releaseVersion'])
    elif sys.argv[1] == 'record':
        state = json.loads(Path('.krishna-release-plan.json').read_text())
        state['commit'] = os.environ['GITHUB_SHA']
        c.put_object(Bucket=bucket, Key=STATE_KEY, Body=json.dumps(state).encode(), ContentType='application/json')
        print('Recorded Shorebird APK baseline', state['releaseVersion'])
    else:
        raise ValueError('Expected plan or record')


if __name__ == '__main__':
    main()
