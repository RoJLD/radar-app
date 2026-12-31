// The folder an app's owner carries to a Linux server of theirs: the app built, its data the first time, and install.sh,
// which plans, installs, copies and restores there. Nothing here reaches a server, and install.sh opens no port: the app
// stays on the server's own 127.0.0.1, behind the web server its owner already runs (or Caddy, with the file given).
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { HUB_FOLDER } from "../hub/folder.ts";
import { Refused, type AloneConfig } from "./config.ts";

/** What the app needs to run there. Node alone: no pnpm, no git, no dependency to install. */
const CARRIED = ["dist", "web", "ui", "devkit", "migrations", "kit.json", "package.json", "push.json", join("tools", "app.mjs"), join("vendor", "hub-web-kit", "package.json"), join("vendor", "hub-web-kit", "src")];
const NEEDED = [join("dist", "server.js"), "kit.json", "package.json", join("tools", "app.mjs"), join("vendor", "hub-web-kit", "src")];

/** Lays the folder; answers its path. `seed`: the store made ready for the address, or null for the code alone. */
export function layServer(cfg: AloneConfig, origin: string, seed: string | null): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(basename(cfg.store))) throw new Refused(`the store's name, ${basename(cfg.store)}, must hold letters, digits, dots and dashes alone`);
  for (const n of NEEDED) if (!existsSync(join(cfg.root, n))) throw new Refused(`${n} is missing: install the app here first (install.ps1 -Alone -Apply)`);
  const folder = join(cfg.root, "data", "place", `${cfg.app}-server`);
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(join(folder, "app"), { recursive: true, mode: 0o700 });
  for (const n of CARRIED) if (existsSync(join(cfg.root, n))) cpSync(join(cfg.root, n), join(folder, "app", n), { recursive: true });
  if (seed) cpSync(seed, join(folder, "app.db"));
  const lay = (name: string, text: string) => writeFileSync(join(folder, name), text, "utf8");
  lay("install.sh", installer(cfg, origin));
  lay(`${cfg.app}.service`, unit(cfg));
  lay(`${cfg.app}-copy.service`, copyUnit(cfg));
  lay(`${cfg.app}-copy.timer`, COPY_TIMER);
  lay("Caddyfile", `# For Caddy, which gets the certificate itself. Another web server must keep the Host and add X-Forwarded-For and -Proto.\n${new URL(origin).host} {\n\treverse_proxy 127.0.0.1:${cfg.port}\n}\n`);
  return folder;
}

/** There the data is already out of the code's folder: its copies stay with it. */
const COPIES = "HUB_APP_COPIES=";
const SANDBOX = `NoNewPrivileges=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectSystem=strict
ProtectHome=yes
ProtectKernelTunables=yes
ProtectControlGroups=yes
RestrictSUIDSGID=yes
UMask=0077`;

const unit = (cfg: AloneConfig) => `[Unit]
Description=${cfg.app}
After=network.target

[Service]
User=app-${cfg.app}
WorkingDirectory=/opt/${HUB_FOLDER}/${cfg.app}
Environment=${COPIES}/var/lib/${HUB_FOLDER}/${cfg.app}/backups
ExecStart=@NODE@ /opt/${HUB_FOLDER}/${cfg.app}/dist/server.js --port ${cfg.port}
ReadWritePaths=/var/lib/${HUB_FOLDER}/${cfg.app}
Restart=always
RestartSec=2
${SANDBOX}

[Install]
WantedBy=multi-user.target
`;

const copyUnit = (cfg: AloneConfig) => `[Unit]
Description=${cfg.app}: the day's copy of its data

[Service]
Type=oneshot
User=app-${cfg.app}
WorkingDirectory=/opt/${HUB_FOLDER}/${cfg.app}
Environment=${COPIES}/var/lib/${HUB_FOLDER}/${cfg.app}/backups
ExecStart=@NODE@ /opt/${HUB_FOLDER}/${cfg.app}/tools/app.mjs copy --daily
ReadWritePaths=/var/lib/${HUB_FOLDER}/${cfg.app}
${SANDBOX}
`;

const COPY_TIMER = `[Unit]
Description=A copy of the data each day

[Timer]
OnCalendar=daily
RandomizedDelaySec=1h
Persistent=yes

[Install]
WantedBy=timers.target
`;

/** A value for sh, whatever it holds. */
const sh = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;

/**
 * The commands on the server. Every name in it was checked (the app's by kit.json's rule, the host by publicOrigin), and is
 * quoted all the same: root runs this. What it writes in the data's folder, it writes as the app's account, which owns it:
 * a link laid there would otherwise lead root elsewhere.
 */
const installer = (cfg: AloneConfig, origin: string) => `#!/bin/sh
# ${cfg.app} on this server (ADR-2026-12-26-kit-place). A plan by default; --apply does it. Safe to run again: data
# already here is never replaced by an installation.
#
#   sudo sh install.sh [--apply]                     installs, or takes this version, back to the former one if it does not start
#   sudo sh install.sh open <your name>              opens the address of an app installed without data
#   sudo sh install.sh key                           your way in, for ten minutes and one use
#   sudo sh install.sh copy                          a copy of the data now, and where it is
#   sudo sh install.sh restore <copy> [--apply]      a copy put back, what is there kept aside
set -eu
APP=${sh(cfg.app)}
ORIGIN=${sh(origin)}
STORE=${sh(basename(cfg.store))}
WHO="app-$APP"
CODE=/opt/${HUB_FOLDER}/$APP
DATA=/var/lib/${HUB_FOLDER}/$APP
PORT=${cfg.port}
HERE=$(cd "$(dirname "$0")" && pwd)

refuse() { echo "refused: $*" >&2; exit 2; }
as_app() { runuser -u "$WHO" -- "$@"; }
lay() { as_app sh -c 'umask 077; rm -f "$1"; cat > "$1"' lay "$2" < "$1"; }
app() { (cd "$CODE" && runuser -u "$WHO" -- env "HUB_APP_COPIES=$DATA/backups" "$NODE" --no-warnings tools/app.mjs "$@"); }
answers() {
  i=0
  while [ $i -lt 30 ]; do
    "$NODE" -e "fetch('http://127.0.0.1:$PORT/api/health').then(r=>r.json()).then(j=>process.exit(j.app==='$APP'?0:1),()=>process.exit(1))" && return 0
    i=$((i + 1)); sleep 1
  done
  return 1
}

NODE=$(command -v "\${NODE:-node}" || true)
[ -n "$NODE" ] || refuse "Node.js 24 or later is needed (https://nodejs.org)"
"$NODE" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 24 ? 0 : 1)' || refuse "Node.js 24 or later is needed, this is $("$NODE" --version)"
command -v systemctl >/dev/null && command -v runuser >/dev/null || refuse "systemd and runuser are needed"

case "\${1:-}" in
  open|key|copy|restore)
    [ "$(id -u)" = 0 ] || refuse "run it with sudo"
    [ -d "$CODE" ] || refuse "$APP is not installed here" ;;
esac
case "\${1:-}" in
  open) [ -n "\${2:-}" ] || refuse "say your name: open <your name>"; app access internet --at "$ORIGIN" --name "$2" --apply; exit ;;
  key) app access key; exit ;;
  copy) app copy; exit ;;
  restore)
    [ -f "\${2:-}" ] || refuse "say which copy: restore <file> [--apply]"
    # The app's own account reads it, wherever it was laid.
    TAKEN=$DATA/restore.db
    trap 'as_app rm -f "$TAKEN"' EXIT
    lay "$2" "$TAKEN"
    if [ "\${3:-}" != --apply ]; then app restore "$TAKEN"; exit; fi
    # Nobody here yet: a server installed again after a loss. The copy brings its owner back, at the address of this server.
    FRESH=no; app access | grep -q '(you)' || FRESH=yes
    systemctl stop "$APP"
    code=0; app restore "$TAKEN" --apply || code=$?
    if [ $code = 0 ] && [ $FRESH = yes ]; then app access internet --at "$ORIGIN" --apply || echo "still closed: sudo sh install.sh open <your name>"; fi
    systemctl start "$APP"
    answers || refuse "$APP does not answer: journalctl -u $APP"
    exit $code ;;
  ""|--apply) ;;
  *) refuse "unknown: $1 ([--apply] | open <your name> | key | copy | restore <copy> [--apply])" ;;
esac

# The service sees neither snap's Node nor one in a person's folder: said now, not by a service that never starts.
case "$NODE:$(readlink -f "$NODE")" in
  /snap/*|*/snap/bin/*|*:/snap/*|*/bin/snap) FROM="snap's" ;;
  /home/*|/root/*|*:/home/*|*:/root/*) FROM="in a person's folder" ;;
  *) FROM= ;;
esac
[ -z "$FROM" ] || refuse "this Node is $FROM ($NODE), and the service could not start it. Install Node.js 24 for the whole server (https://nodejs.org/en/download), then name it: sudo env NODE=/usr/bin/node sh install.sh"

SEED=no; [ -f "$HERE/app.db" ] && [ ! -f "$DATA/$STORE" ] && SEED=yes
echo "$APP, for $ORIGIN, on 127.0.0.1:$PORT:"
echo "  the account $WHO, which can only run it"
echo "  the code in $CODE, the data in $DATA (0700)"
if [ $SEED = yes ]; then echo "  the data carried here"; elif [ -d "$DATA" ]; then echo "  the data already here, left as it is"; else echo "  no data: it starts empty"; fi
echo "  the services $APP and $APP-copy.timer (a copy a day, kept 14 days in $DATA/backups)"
echo "  not done: the address. Give Caddyfile to your web server, and its name to your DNS"
if [ "\${1:-}" != --apply ]; then echo "a plan only: sudo sh install.sh --apply does it"; exit; fi
[ "$(id -u)" = 0 ] || refuse "run it with sudo"

id "$WHO" >/dev/null 2>&1 || useradd --system --user-group --home-dir "$DATA" --no-create-home --shell /usr/sbin/nologin "$WHO"
install -d -m 755 /opt/${HUB_FOLDER} /var/lib/${HUB_FOLDER}
install -d -o "$WHO" -g "$WHO" -m 700 "$DATA"
BEFORE=
if [ -d "$CODE" ]; then
  systemctl stop "$APP" 2>/dev/null || true
  BEFORE=$(app copy | sed -n 's/^.*: \\(\\/.*\\.db\\)$/\\1/p')
  rm -rf "$CODE.former"; mv "$CODE" "$CODE.former"
fi
cp -R "$HERE/app" "$CODE"
chown -R root:root "$CODE"; chmod -R u=rwX,go=rX "$CODE"
ln -s "$DATA" "$CODE/data"
[ $SEED = no ] || lay "$HERE/app.db" "$DATA/$STORE"
for u in "$APP.service" "$APP-copy.service" "$APP-copy.timer"; do sed "s#@NODE@#$NODE#" "$HERE/$u" > "/etc/systemd/system/$u"; done
systemctl daemon-reload
systemctl enable --quiet "$APP" "$APP-copy.timer"
systemctl start "$APP" "$APP-copy.timer"
if answers; then
  rm -rf "$CODE.former"
  if app access | grep -q '(you)'; then echo "$APP runs. Your way in, once the address leads here: sudo sh install.sh key"
  else echo "$APP runs, empty and closed: sudo sh install.sh restore <copy> --apply, or sudo sh install.sh open <your name>"; fi
  [ $SEED = no ] || echo "the data is in its place: delete this folder's app.db"
  exit 0
fi
systemctl stop "$APP"
if [ -d "$CODE.former" ]; then
  rm -rf "$CODE"; mv "$CODE.former" "$CODE"
  if [ -n "$BEFORE" ]; then
    as_app sh -c 'umask 077; rm -f "$2-wal" "$2-shm"; cp "$1" "$2"' back "$BEFORE" "$DATA/$STORE"
  fi
  systemctl start "$APP"
  echo "error: this version did not start (journalctl -u $APP); the former one and its data are back" >&2
else
  echo "error: $APP does not start: journalctl -u $APP" >&2
fi
exit 1
`;
