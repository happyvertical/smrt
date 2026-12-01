#!/bin/sh
# Run the real supervisor the way a locked-down pod would, on an ordinary Linux
# kernel: a private mount and process namespace, everything read-only and
# nosuid, no shared folders but an empty /dev/shm, exactly three capabilities.
# Called as root by src/runner/privileged.test.ts through `unshare`; changes
# nothing outside its own mount namespace.
#   privileged.sh <setup> <node> <bundle folder> <NAME=value...>
set -eu
setup=$1 node=$2 dir=$3
shift 3
if [ "$setup" != writable-root ]; then
  while read -r _ _ _ _ point _; do
    mount -o remount,bind,ro,nosuid "$(printf '%b' "$point")" 2>/dev/null || true
  done < /proc/self/mountinfo
fi
for shared in /tmp /var/tmp /run; do
  mount -t tmpfs -o ro,nosuid,nodev,mode=0755 tmpfs "$shared"
done
mount -t tmpfs -o nosuid,nodev,mode=1777 tmpfs /dev/shm
if [ "$setup" = used-shared-folder ]; then : > /dev/shm/left-over; fi
case $setup in
  nested-folder | used-nested-folder | open-nested-folder | writable-file)
    mount -t tmpfs -o nosuid,nodev,mode=0755 tmpfs /run
    mkdir -p /run/a/shared
    chmod 0755 /run/a
    ;;
esac
case $setup in
  nested-folder) chmod 1777 /run/a/shared ;;
  used-nested-folder)
    chmod 1777 /run/a/shared
    : > /run/a/shared/left-over
    ;;
  open-nested-folder) chmod 0777 /run/a/shared ;;
  writable-file)
    : > /run/a/open
    chmod 0666 /run/a/open
    ;;
esac
caps=-all,+setuid,+setgid,+kill
nnp=--no-new-privs
flags='--disable-sigusr1 --no-addons --disable-proto=throw --disallow-code-generation-from-strings --max-old-space-size=96'
case $setup in
  extra-capability) caps=$caps,+net_raw ;;
  no-kill) caps=-all,+setuid,+setgid ;;
  no-nnp) nnp= ;;
  no-flags) flags= ;;
esac
user=
if [ "$setup" = not-root ]; then user='--reuid=65534 --regid=65534 --clear-groups'; fi
cd /
# shellcheck disable=SC2086
exec setpriv $nnp $user --inh-caps=-all --bounding-set="$caps" \
  env -i PATH=/usr/bin:/bin "$@" "$node" $flags "$dir/supervisor.mjs"
