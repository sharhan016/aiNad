# Process-boundary fixture only. Never used by the app.
import json
import os
import sys
import time
for line in sys.stdin:
    message = json.loads(line)
    mode = os.environ.get('AINAD_STT_MODEL', 'ok')
    if mode == 'crash':
        sys.exit(9)
    if mode == 'malformed':
        print('not-json', flush=True)
        continue
    if mode == 'delay':
        time.sleep(30)
    result = dict(model='fixture', device='cpu', requestedComputeType='int8', computeType='int8', fallback=False, loadMs=0)
    print(json.dumps(dict(v=1, id=message['id'], ok=True, result=result)), flush=True)
