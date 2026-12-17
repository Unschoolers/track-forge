#!/usr/bin/env bash
set -euo pipefail
channel="${1:-}"
version="${2:-}"
case "$channel" in
  github)
    [[ "$version" =~ ^[1-9][0-9]{0,9}\.[1-9][0-9]{0,5}$ ]]
    setting=TRACKFORGE_MIN_GITHUB_BUILD
    advance_setting=TRACKFORGE_CUP_ADVANCE_GITHUB_BUILD
    calendar_setting=TRACKFORGE_CUP_CALENDAR_GITHUB_BUILD
    round_rules_setting=TRACKFORGE_CUP_ROUND_RULES_GITHUB_BUILD
    verified_setting=TRACKFORGE_CUP_VERIFIED_GITHUB_BUILD
    shifted_setting=TRACKFORGE_CUP_SHIFTED_GITHUB_BUILD
    ;;
  play)
    [[ "$version" =~ ^[1-9][0-9]{0,9}$ ]]
    (( version <= 2100000000 ))
    setting=TRACKFORGE_MIN_PLAY_VERSION_CODE
    advance_setting=TRACKFORGE_CUP_ADVANCE_PLAY_BUILD
    calendar_setting=TRACKFORGE_CUP_CALENDAR_PLAY_BUILD
    round_rules_setting=TRACKFORGE_CUP_ROUND_RULES_PLAY_BUILD
    verified_setting=TRACKFORGE_CUP_VERIFIED_PLAY_BUILD
    shifted_setting=TRACKFORGE_CUP_SHIFTED_PLAY_BUILD
    ;;
  *) echo 'Invalid release channel.' >&2; exit 1 ;;
esac

if [[ "${TRACKFORGE_API_URL:-}" != 'https://trackforge-api-prod-b4hnfbdydqc7buf4.canadacentral-01.azurewebsites.net' ]]; then
  echo 'Invalid production API URL.' >&2
  exit 1
fi
url="$TRACKFORGE_API_URL/api/trackforge/client-version"
# Verify the compatible API and the new native header's CORS contract before changing production.
# First Play promotion may open an explicitly unreleased channel, never an outdated client.
if ! curl --fail --silent --show-error --max-time 15 -H "X-TrackForge-Client: $channel/$version" "$url" | jq -e --arg channel "$channel" '(.required == false) or ($channel == "play" and .required == true and .unreleased == true and .minimum == null)' >/dev/null; then
  echo 'Published client is not accepted by the deployed release policy.' >&2
  exit 1
fi
headers=$(curl --fail --silent --show-error --max-time 15 -X OPTIONS -H 'Origin: https://trackforge.local' -H 'Access-Control-Request-Method: GET' -H 'Access-Control-Request-Headers: authorization,x-trackforge-client' -D - -o /dev/null "$url")
if ! grep -Eiq '^access-control-allow-headers: .*x-trackforge-client' <<< "$headers"; then
  echo 'Production API CORS preflight does not allow the client version header.' >&2
  exit 1
fi
current=$(az functionapp config appsettings list -g "$RESOURCE_GROUP" -n "$APP_NAME" --query "[?name=='$setting'].value | [0]" -o tsv --only-show-errors)
if [[ "${3:-}" != '' && "${3:-}" != 'cup-advance-v1' && "${3:-}" != 'cup-calendar-v2' && "${3:-}" != 'cup-round-rules-v1' && "${3:-}" != 'cup-verified-v1' && "${3:-}" != 'cup-verified-v2' ]]; then
  echo 'Invalid release compatibility contract.' >&2; exit 1
fi
settings=("$setting=$version")
if [[ "${3:-}" == 'cup-advance-v1' || "${3:-}" == 'cup-calendar-v2' || "${3:-}" == 'cup-round-rules-v1' || "${3:-}" == 'cup-verified-v1' || "${3:-}" == 'cup-verified-v2' ]]; then settings+=("$advance_setting=$version"); fi
if [[ "${3:-}" == 'cup-calendar-v2' || "${3:-}" == 'cup-round-rules-v1' || "${3:-}" == 'cup-verified-v1' || "${3:-}" == 'cup-verified-v2' ]]; then settings+=("$calendar_setting=$version"); fi
if [[ "${3:-}" == 'cup-round-rules-v1' || "${3:-}" == 'cup-verified-v1' || "${3:-}" == 'cup-verified-v2' ]]; then settings+=("$round_rules_setting=$version"); fi
if [[ "${3:-}" == 'cup-verified-v1' || "${3:-}" == 'cup-verified-v2' ]]; then settings+=("$verified_setting=$version"); fi
if [[ "${3:-}" == 'cup-verified-v2' ]]; then settings+=("$shifted_setting=$version"); fi
if [[ "$current" == "$version" && "${3:-}" == '' ]]; then
  echo "Release policy already current."
elif [[ -n "$current" && "$current" != null ]] && [[ "$(printf '%s\n%s\n' "$current" "$version" | sort -V | tail -1)" != "$version" ]]; then
  echo 'Refusing to lower the minimum client version.' >&2
  exit 1
else
  az functionapp config appsettings set -g "$RESOURCE_GROUP" -n "$APP_NAME" --settings "${settings[@]}" --output none --only-show-errors
fi
# App settings refresh may restart the Function App. Verify both old and current identities.
for attempt in {1..24}; do
  if curl --fail --silent --show-error --max-time 10 -H "X-TrackForge-Client: $channel/$version" "$url" | jq -e --arg minimum "$version" '.required == false and .minimum == $minimum' >/dev/null &&
     curl --fail --silent --show-error --max-time 10 "$url" | jq -e '.required == true' >/dev/null; then
    echo "Published $channel minimum: $version."
    exit 0
  fi
  sleep 5
done
echo 'Release policy readback failed; inspect production settings before migration.' >&2
exit 1
