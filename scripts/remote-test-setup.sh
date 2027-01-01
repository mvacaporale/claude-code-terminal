#!/bin/bash
# Fake remote box for scripts/remote-scenario.mjs (Linux cloud container, run as root):
# an sshd, a separate user "remote" reachable as ssh host "testbox", mosh, lsof, and
# fake `claude` / `codex` CLIs that write session files and transcripts like the real ones.
set -e
here=$(cd "$(dirname "$0")" && pwd)
command -v sshd >/dev/null && command -v mosh >/dev/null && command -v lsof >/dev/null ||
  { apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq openssh-server mosh lsof locales >/dev/null; }
locale -a | grep -qi en_us.utf8 || { sed -i 's/^# *en_US.UTF-8/en_US.UTF-8/' /etc/locale.gen; locale-gen >/dev/null; }
id remote >/dev/null 2>&1 || useradd -m -s /bin/bash remote
mkdir -p /run/sshd /root/.ssh /home/remote/.ssh /home/remote/Vault
[ -f /root/.ssh/id_ed25519 ] || ssh-keygen -q -t ed25519 -N '' -f /root/.ssh/id_ed25519
cp /root/.ssh/id_ed25519.pub /home/remote/.ssh/authorized_keys
chown -R remote:remote /home/remote && chmod 700 /home/remote/.ssh && chmod 600 /home/remote/.ssh/authorized_keys
ssh-keygen -A >/dev/null 2>&1
pgrep -x sshd >/dev/null || /usr/sbin/sshd
grep -q "Host testbox" /root/.ssh/config 2>/dev/null || cat >> /root/.ssh/config <<'CFG'
Host testbox
  HostName 127.0.0.1
  User remote
  StrictHostKeyChecking no
  UserKnownHostsFile /dev/null
  LogLevel ERROR
CFG
install -m 755 "$here/fake-claude" /usr/local/bin/claude
install -m 755 "$here/fake-codex" /usr/local/bin/codex
# Start clean: no agent files on the box or in the test HOME.
rm -rf /home/remote/.codex /home/remote/.claude /tmp/lh/.codex /tmp/lh/.claude
su - remote -c 'tmux kill-server' 2>/dev/null || true
ssh -o BatchMode=yes testbox true && echo "testbox ready"
