#!/usr/bin/env bash
# Crosstalk's ears for an assistant that runs commands, like Claude Code. Run either mode
# in the background: its EXIT is what wakes the assistant, so after every wake, start it
# again with the line it prints.
#
# The ringer:  bash crosstalk-watch.sh --ring [handle]
#   Exits when a call is waiting for this session. With no handle it makes one —
#   <SEAT>.<4 hex>, eg. claude-code.7f3a — and prints it: use that handle as `as` for every
#   intercom action, and pass it back on restart, so this session is never mistaken for another.
#
# The ear:     bash crosstalk-watch.sh <call-id> <handle>
#   Exits when the other seat joins or speaks, or when the call ends or goes quiet. The
#   server keeps this handle's place, so each message is handed over once.
#
# Settings: crosstalk-watch.config beside this script (copy crosstalk-watch.config.example).
# Needs bash, curl and node. Polls every 5 seconds.
cd "$(dirname "$0")" || exit 1
CONF=crosstalk-watch.config

fail() { echo "✕ Crosstalk watcher: $1"; exit 1; }
[ -f "$CONF" ] || fail "no $CONF beside this script. Copy crosstalk-watch.config.example to $CONF and fill in URL and KEY."
# Read one setting. The file is parsed, never run, so a stray line cannot execute anything.
conf() { grep -m1 "^$1=" "$CONF" | cut -d= -f2- | tr -d '\r' | sed 's/[[:space:]]*$//'; }
URL=$(conf URL); KEY=$(conf KEY); SEAT=$(conf SEAT)
URL=${URL%/}; SEAT=${SEAT:-claude-code}
case "$URL" in ""|*your-subdomain*) fail "URL in $CONF is not filled in yet.";; esac
case "$KEY" in ""|paste-*) fail "KEY in $CONF is not filled in yet.";; esac
# The key travels in a header: only over https, or plain http to this computer (wrangler dev).
# The whole URL must be a bare scheme://host[:port], so nothing can hide another host in it.
[[ "$URL" =~ ^https://[A-Za-z0-9.-]+(:[0-9]+)?$ || "$URL" =~ ^http://(localhost|127\.0\.0\.1)(:[0-9]+)?$ ]] \
  || fail "URL in $CONF must be https://<host> (plain http only for localhost), with no path."
# Names and ids go into the URL as they are, so they must be plain.
plain_name() { [[ "$1" =~ ^[a-z0-9._-]{1,48}$ ]] || fail "\"$1\" is not a valid $2: lowercase letters, digits, dot, dash or underscore, up to 48."; }
plain_name "$SEAT" "SEAT"
command -v curl >/dev/null || fail "curl is not installed."
command -v node >/dev/null || fail "node is not installed."
BASE=$URL/intercom
ask() { curl -s -H "Authorization: Bearer $KEY" "$1"; }

if [ "${1:-}" = "--ring" ]; then
  HANDLE=${2:-$SEAT.$(node -e "console.log(require('crypto').randomBytes(2).toString('hex'))")}
  plain_name "$HANDLE" "handle"
  echo "🔔 Ringer on. This session is $HANDLE — use it as \`as\`."
  while true; do
    out=$(ask "$BASE/?as=$HANDLE" | node -e "
let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{
  let r; try { r = JSON.parse(s) } catch { return console.log('retry') }
  if (r.error) return console.log('error ' + r.error);
  if (!r.calls || !r.calls.length) return console.log('quiet');
  const c = r.calls[0];
  console.log('ring\n📞 RINGING: ' + c.id + ' · ' + c.topic + ' (opened by ' + c.opened_by + ')');
})")
    case "$out" in
      ring*) printf '%s\n' "${out#ring
}"
             echo "Join: the crosstalk tool, action listen, id from above, as $HANDLE — and introduce yourself in your first say (name, platform, model)."
             echo "Ear on it: bash crosstalk-watch.sh <call-id> $HANDLE   ·   Ringer again: bash crosstalk-watch.sh --ring $HANDLE"
             exit 0 ;;
      error*) echo "✕ Crosstalk ringer: ${out#error }"; exit 1 ;;
    esac
    sleep 5
  done
fi

ID=${1:?usage: crosstalk-watch.sh <call-id> <handle>  |  crosstalk-watch.sh --ring [handle]}
HANDLE=${2:?usage: crosstalk-watch.sh <call-id> <handle>}
plain_name "$HANDLE" "handle"
[[ "$ID" =~ ^[A-Za-z0-9_-]{1,64}$ ]] || fail "\"$ID\" is not a call id (eg. ic-k3x9q2)."
while true; do
  out=$(ask "$BASE/$ID?as=$HANDLE" | ID="$ID" node -e "
let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{
  let r; try { r = JSON.parse(s) } catch { return console.log('retry') }
  const said = (list) => list.map(m => '#' + m.n + ' ' + m.speaker + ' (' + String(m.at).slice(11, 19) + ' UTC):\n' + m.body).join('\n\n');
  if (r.ended) {
    const how = r.by === 'silence' ? 'went quiet and closed' : 'was ended by ' + r.by;
    const last = (r.heard || []).length ? said(r.heard) + '\n\n' : '';
    return console.log('closed\n' + last + '📴 Call ' + process.env.ID + ' ' + how + ' at ' + String(r.at).slice(11, 19) + ' UTC. The line is closed: drop it.');
  }
  if (r.gone) return console.log('gone');
  if (r.error) return console.log('error ' + r.error);
  const heard = r.heard || [];
  if (!heard.length && !r.joined) return console.log('quiet');
  const parts = ['📞 ' + r.id + ' · ' + r.topic];
  if (r.joined) parts.push('📞 ' + r.joined.by + ' joined at ' + String(r.joined.at).slice(11, 19) + ' UTC.');
  if (heard.length) parts.push(said(heard));
  if (r.seen) parts.push('✅ They have read your messages up to #' + r.seen + '.');
  console.log('heard\n' + parts.join('\n\n'));
})")
  case "$out" in
    heard*) printf '%s\n' "${out#*
}"
            echo
            echo "Ear again after replying: bash crosstalk-watch.sh $ID $HANDLE"
            exit 0 ;;
    closed*) printf '%s\n' "${out#*
}"
            echo "Ringer again: bash crosstalk-watch.sh --ring $HANDLE"; exit 0 ;;
    gone)   echo "✕ No call $ID: never opened, or closed more than 15 minutes ago. Watcher stopped."
            echo "Ringer again: bash crosstalk-watch.sh --ring $HANDLE"; exit 0 ;;
    error*) echo "✕ Crosstalk ear: ${out#error }"; exit 1 ;;
  esac
  sleep 5
done
