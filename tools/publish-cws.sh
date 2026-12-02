#!/usr/bin/env bash
# Uploads a zip to the existing Chrome Web Store item and submits it for review (Chrome Web Store API v2).
# CI runs this on a version tag; see "Publishing" in README.md.
#   env: TOKEN (OAuth access token, scope chromewebstore), PUBLISHER (publisher ID), ITEM (extension ID)
#   usage: tools/publish-cws.sh job-hunt-focus.zip
set -euo pipefail
zip=${1:?usage: publish-cws.sh <zip>}
: "${TOKEN:?}" "${PUBLISHER:?}" "${ITEM:?}"
api=${CWS_API:-https://chromewebstore.googleapis.com} # CWS_API: a fake server, for testing this script
item="publishers/$PUBLISHER/items/$ITEM"
auth=(-H "Authorization: Bearer $TOKEN")
field() { jq -r "$1 // empty"; }
# curl, but a failed request prints the store's error message (to stderr, outside the captured output).
call() {
  local out
  if ! out=$(curl -sS --fail-with-body "${auth[@]}" "$@"); then echo "::error::Chrome Web Store API: $out" >&2; return 1; fi
  printf '%s' "$out"
}

up=$(call -X POST -T "$zip" "$api/upload/v2/$item:upload")
echo "upload: $up"
state=$(field .uploadState <<<"$up")
# Large packages are processed in the background: poll for up to 5 minutes.
for _ in $(seq 1 30); do
  [[ $state == IN_PROGRESS || $state == UPLOAD_IN_PROGRESS ]] || break
  sleep 10
  state=$(call "$api/v2/$item:fetchStatus" | field .lastAsyncUploadState)
done
if [[ $state != SUCCEEDED ]]; then
  echo "::error::Upload failed (state: ${state:-none}). The manifest version must be higher than the one in the store."
  exit 1
fi

pub=$(call -X POST -H 'Content-Type: application/json' -d '{}' "$api/v2/$item:publish")
echo "publish: $pub"
state=$(field .state <<<"$pub")
case $state in
  PENDING_REVIEW | STAGED | PUBLISHED | PUBLISHED_TO_TESTERS) echo "Submitted. Store state: $state" ;;
  *) echo "::error::The store did not accept the submission (state: ${state:-none})."; exit 1 ;;
esac
