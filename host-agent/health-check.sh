#!/usr/bin/env bash
# home-dashboard host agent. Runs as root from a systemd timer (every 5 minutes)
# and writes one JSON file with this host's stats, disks and health checks.
# The dashboard only reads that file; this script changes nothing on the host.
#
#   OUT=/var/lib/home-dashboard/health.json   where to write
#   RESTIC_STATUS=/var/lib/restic/last.json   optional: {"ok":true,"at":"...","added":"2.1 GB"}
#   RESTIC_CHECK_STATUS=/var/lib/restic/check.json  optional, same shape
#   CERT_HOST=tiny.<tailnet>.ts.net           optional: check this HTTPS certificate
#   CONTAINERS=1                              add CPU and memory per running container
#                                             (on by default in WSL, where the dashboard
#                                             has no Docker access of its own)
#   WINDOWS_DRIVES=/mnt/c/ProgramData/home-dashboard/drives.json
#                                             WSL only: drive health written on the Windows
#                                             side by host-agent/windows/drives.ps1, which also
#                                             writes host.json next to it: the PC's own CPU and
#                                             RAM, drive letters and GPU, used in place of WSL's
#
# Needs: bash, coreutils, jq, smartmontools (smartctl; not used in WSL).
set -uo pipefail

OUT="${OUT:-/var/lib/home-dashboard/health.json}"
NOW="$(date -Iseconds)"
mkdir -p "$(dirname "$OUT")"
TMP="$(mktemp "${OUT}.XXXXXX")"
trap 'rm -f "$TMP"' EXIT
checks='[]'
drives='[]'
containers=null
# WSL sees only virtual disks; the real drives are read on the Windows side
IS_WSL=0; grep -qi microsoft /proc/version 2>/dev/null && IS_WSL=1

add_check() { # id name level result detail lastRun
  checks="$(jq -c --arg id "$1" --arg name "$2" --arg level "$3" --arg result "$4" --arg detail "$5" --arg lastRun "${6:-$NOW}" \
    '. + [{id:$id,name:$name,level:$level,result:$result,detail:$detail,lastRun:$lastRun}]' <<<"$checks")"
}

# ---- Stats -------------------------------------------------------------------
read -r _ u n s idle iow irq sirq _ < /proc/stat
sleep 1
read -r _ u2 n2 s2 idle2 iow2 irq2 sirq2 _ < /proc/stat
busy=$(( (u2+n2+s2+irq2+sirq2) - (u+n+s+irq+sirq) ))
total=$(( busy + (idle2+iow2) - (idle+iow) ))
cpu=$(( total > 0 ? busy * 100 / total : 0 ))
mem_total=$(awk '/MemTotal/ {print $2*1024}' /proc/meminfo)
mem_avail=$(awk '/MemAvailable/ {print $2*1024}' /proc/meminfo)
uptime_s=$(cut -d. -f1 /proc/uptime)
temp=null
if [ -r /sys/class/thermal/thermal_zone0/temp ]; then
  temp=$(awk '{printf "%.1f", $1/1000}' /sys/class/thermal/thermal_zone0/temp)
fi

# WSL: report the PC, not the WSL VM (WSL gets only part of the RAM, and its CPU figure
# misses Windows' own load). host.json is written by host-agent/windows/drives.ps1.
win_host=""
if [ "$IS_WSL" = 1 ]; then
  WIN_HOST="$(dirname "${WINDOWS_DRIVES:-/mnt/c/ProgramData/home-dashboard/drives.json}")/host.json"
  if [ -r "$WIN_HOST" ] && [ $(( $(date +%s) - $(stat -c %Y "$WIN_HOST") )) -le 1800 ]; then
    win_host=$(tr -d '\r' < "$WIN_HOST" | sed '1s/^\xEF\xBB\xBF//' | jq -c . 2>/dev/null) || win_host=""
  fi
fi
if [ -n "$win_host" ]; then
  wcpu=$(jq -r '.cpu // empty' <<<"$win_host"); [ -n "$wcpu" ] && cpu=$wcpu
  wtotal=$(jq -r '.ram.total // empty' <<<"$win_host")
  if [ -n "$wtotal" ]; then
    mem_avail=$(( wtotal - $(jq -r '.ram.used' <<<"$win_host") )); mem_total=$wtotal
  fi
fi

# GPU: nvidia-smi (also works inside WSL), else the Windows counters from host.json
gpu=null
NVSMI=$(command -v nvidia-smi || ls /usr/lib/wsl/lib/nvidia-smi 2>/dev/null || true)
if [ -n "$NVSMI" ]; then
  gpu=$("$NVSMI" --query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw --format=csv,noheader,nounits 2>/dev/null \
    | jq -Rsc 'split("\n") | map(select(length > 0) | split(", ") | map(gsub("^\\s+|\\s+$"; "")))
        | map({name: .[0], util: (.[1] | tonumber? // null), memUsed: ((.[2] | tonumber? // null) | if . then . * 1048576 else . end),
               memTotal: ((.[3] | tonumber? // null) | if . then . * 1048576 else . end), temp: (.[4] | tonumber? // null),
               watts: (.[5] | tonumber? // null)})
        | if length == 0 then null else .[0] end') || gpu=null
  [ -z "$gpu" ] && gpu=null
fi
if [ "$gpu" = null ] && [ -n "$win_host" ]; then gpu=$(jq -c '.gpu // null' <<<"$win_host"); fi

# CPU history: keep the last 72 samples (6 hours at 5 minutes) next to the output
HIST="${OUT%.json}.cpu"
echo "$cpu" >> "$HIST"
tail -n 72 "$HIST" > "$HIST.tmp" && mv "$HIST.tmp" "$HIST"
cpu_history=$(jq -sc '.' "$HIST")

# ---- Disks: real filesystems only ---------------------------------------------
disks=$(df -B1 --output=source,fstype,size,used,target \
    -x tmpfs -x devtmpfs -x overlay -x squashfs -x vfat -x efivarfs -x 9p -x rootfs -x fuse.snapfuse 2>/dev/null \
  | tail -n +2 \
  | jq -Rsc 'split("\n") | map(select(length > 0) | [splits(" +")])
      | map({device: .[0], fs: .[1], total: (.[2] | tonumber), used: (.[3] | tonumber), mount: (.[4:] | join(" "))})
      | map(select(.total > 0 and (.mount | test("^/(snap|usr/lib/wsl|usr/src|boot/efi|init)") | not)))
      | map(. + {label: (if .mount == "/" then "root" else .mount end)})')
# WSL: its own disk is a virtual file on a Windows drive; list the Windows drive letters instead
if [ -n "$win_host" ] && [ "$(jq '.volumes | length' <<<"$win_host")" -gt 0 ]; then
  disks=$(jq -c '[.volumes[] | {device: .letter, fs: "ntfs", total, used, mount: .letter,
                   label: (.letter + (if (.name // "") != "" then " " + .name else "" end))}]' <<<"$win_host")
fi

# ---- SMART (needs root) -------------------------------------------------------
if [ "$IS_WSL" = 0 ] && command -v smartctl >/dev/null; then
  for dev in $(smartctl --scan | awk '{print $1}'); do
    name=$(basename "$dev")
    j=$(smartctl -j -i -H -A -l selftest "$dev" 2>/dev/null) || true
    [ -z "$j" ] && continue
    passed=$(jq -r '.smart_status.passed // empty' <<<"$j")
    t=$(jq -r '.temperature.current // empty' <<<"$j")
    wear=$(jq -r '.nvme_smart_health_information_log.percentage_used // empty' <<<"$j")
    realloc=$(jq -r '[.ata_smart_attributes.table[]? | select(.id==5) | .raw.value][0] // empty' <<<"$j")
    last=$(jq -r '(.nvme_self_test_log.table // .ata_smart_self_test_log.standard.table // [])[0] | .status.string // empty' <<<"$j")
    detail=""
    [ -n "$wear" ] && detail="wear ${wear}%"
    [ -n "$realloc" ] && detail="${realloc} reallocated"
    [ -n "$t" ] && detail="${detail:+$detail · }${t} °C"
    [ -n "$last" ] && detail="${detail:+$detail · }last test: ${last}"
    if [ "$passed" = "true" ]; then
      level=ok; result=Passed
      if [ -n "$realloc" ] && [ "$realloc" -gt 0 ]; then level=warn; result="Reallocated sectors"; fi
      if [ -n "$wear" ] && [ "$wear" -ge 80 ]; then level=warn; result="Worn"; fi
    elif [ "$passed" = "false" ]; then level=bad; result=Failing
    else level=unknown; result="No SMART data"; fi
    add_check "smart-$name" "SMART health · $name" "$level" "$result" "$detail"

    # The drive itself, for the Drives table: identity, hours, data written, usage.
    # NVMe counts data in units of 512,000 bytes; ATA attribute 241 counts 512-byte LBAs.
    blk=$name; [[ "$blk" =~ ^nvme[0-9]+$ ]] && blk="${blk}n1"
    usage=$(lsblk -J -b -o FSUSED,FSSIZE "/dev/$blk" 2>/dev/null \
      | jq -c '[.blockdevices[] | .. | objects | select(.fssize != null and .fsused != null)
               | {u: (.fsused | tonumber), t: (.fssize | tonumber)}]
               | if length == 0 then null else {used: (map(.u) | add), total: (map(.t) | add)} end' 2>/dev/null)
    drives=$(jq -c --arg name "$name" --arg level "$level" --arg result "$result" --argjson usage "${usage:-null}" \
      '. as $d | input | . + [{
         name: $name,
         model: ($d.model_name // $d.model_family // null),
         type: ($d.device.type // null),
         capacity: ($d.user_capacity.bytes // $d.nvme_total_capacity // null),
         level: $level, result: $result,
         temp: ($d.temperature.current // null),
         powerOnHours: ($d.power_on_time.hours // null),
         written: (if $d.nvme_smart_health_information_log.data_units_written != null
                   then $d.nvme_smart_health_information_log.data_units_written * 512000
                   else ([$d.ata_smart_attributes.table[]? | select(.id == 241) | .raw.value][0] // null) | if . == null then null else . * 512 end end),
         wear: ($d.nvme_smart_health_information_log.percentage_used // null),
         mediaErrors: ($d.nvme_smart_health_information_log.media_errors // null),
         reallocated: ([$d.ata_smart_attributes.table[]? | select(.id == 5) | .raw.value][0] // null),
         usage: $usage
       }]' <<<"$j"$'\n'"$drives")
  done
fi

# ---- Windows drives (WSL): written by host-agent/windows/drives.ps1 as SYSTEM -----
WIN_DRIVES="${WINDOWS_DRIVES:-/mnt/c/ProgramData/home-dashboard/drives.json}"
if [ "$IS_WSL" = 1 ] && [ -r "$WIN_DRIVES" ]; then
  # Ignore a file older than 30 minutes (the Windows task stopped)
  if [ $(( $(date +%s) - $(stat -c %Y "$WIN_DRIVES") )) -le 1800 ]; then
    win=$(tr -d '\r' < "$WIN_DRIVES" | sed '1s/^\xEF\xBB\xBF//' | jq -c 'if type == "array" then . else [.] end' 2>/dev/null) || win=""
    [ -n "$win" ] && drives=$(jq -c --argjson w "$win" '. + $w' <<<"$drives")
    for row in $(jq -c '.[] | {name, level, result, temp}' <<<"${win:-[]}"); do
      add_check "smart-$(jq -r .name <<<"$row")" "SMART health · $(jq -r .name <<<"$row")" "$(jq -r .level <<<"$row")" "$(jq -r .result <<<"$row")" \
        "$(jq -r 'if .temp then "\(.temp) °C" else "" end' <<<"$row")"
    done
  else
    add_check smart-windows "SMART health (Windows)" warn "Stale" "drives.json not updated for 30 min: check the scheduled task"
  fi
fi

# ---- Containers: CPU and memory (WSL by default, or CONTAINERS=1) -------------
# docker stats reports CPU per core (100% = one core); divide by the core count so it
# reads as a share of the whole machine, like the dashboard's other CPU figures.
if [ "${CONTAINERS:-$IS_WSL}" = 1 ] && command -v docker >/dev/null; then
  hidden=$(docker ps -q --no-trunc --filter label=dashboard.hide=true 2>/dev/null | jq -Rsc 'split("\n") | map(select(length > 0))')
  containers=$(docker stats --no-stream --no-trunc --format '{{json .}}' 2>/dev/null \
    | jq -sc --argjson cores "$(nproc)" --argjson hidden "${hidden:-[]}" '
        def size: capture("(?<n>[0-9.]+)\\s*(?<u>[A-Za-z]*)") as $m
          | ($m.n | tonumber) * ({"B":1,"kB":1e3,"KB":1e3,"KiB":1024,"MB":1e6,"MiB":1048576,"GB":1e9,"GiB":1073741824,"TB":1e12,"TiB":1099511627776}[$m.u] // 1);
        map(select(.ID as $id | $hidden | index($id) | not))
        | map({name: .Name, cpu: (((.CPUPerc | rtrimstr("%") | tonumber) / $cores * 10 | round) / 10),
               mem: ((.MemUsage | split(" / ")[0]) | size | round)})
        | sort_by(-.cpu)') || containers=null
  [ -z "$containers" ] && containers=null
fi

# ---- Kernel log: disk and filesystem errors in the last 7 days -----------------
errs=$(journalctl -k --since "-7 days" -q --no-pager 2>/dev/null | grep -Eci 'I/O error|EXT4-fs error|BTRFS error|mmc.*error|blk_update_request' || true)
if [ "${errs:-0}" -gt 0 ]; then add_check kernel-disk-errors "Disk errors (kernel log)" warn "$errs found" "last 7 days"
else add_check kernel-disk-errors "Disk errors (kernel log)" ok "None" "last 7 days"; fi

# ---- Filesystem check at boot ------------------------------------------------
fsck_fail=$(journalctl -b -q --no-pager -u 'systemd-fsck*' 2>/dev/null | grep -Eci 'error|corrupt|UNEXPECTED' || true)
boot_at=$(date -Iseconds -d "@$(( $(date +%s) - uptime_s ))")
if [ "${fsck_fail:-0}" -gt 0 ]; then add_check fsck "Filesystem check at boot" bad "Errors" "see journalctl -b -u systemd-fsck*" "$boot_at"
else add_check fsck "Filesystem check at boot" ok "Clean" "" "$boot_at"; fi

# ---- Failed systemd units ----------------------------------------------------
failed=$(systemctl list-units --state=failed --no-legend --plain 2>/dev/null | awk '{print $1}')
count=$(grep -c . <<<"$failed" || true)
if [ "${count:-0}" -gt 0 ]; then add_check systemd-failed "Failed systemd units" bad "$count" "$(paste -sd ', ' <<<"$failed")"
else add_check systemd-failed "Failed systemd units" ok "0" ""; fi

# ---- OS updates and reboot ---------------------------------------------------
if [ -f /var/run/reboot-required ]; then
  add_check os-updates "OS updates" warn "Reboot needed" "$(head -c 120 /var/run/reboot-required.pkgs 2>/dev/null | paste -sd ' ')" \
    "$(date -Iseconds -r /var/run/reboot-required)"
elif command -v apt-get >/dev/null; then
  pending=$(apt-get -s upgrade 2>/dev/null | grep -c '^Inst ' || true)
  sec=$(apt-get -s upgrade 2>/dev/null | grep '^Inst ' | grep -ci security || true)
  if [ "${sec:-0}" -gt 0 ]; then add_check os-updates "OS updates" warn "$sec security" "$pending pending"
  else add_check os-updates "OS updates" ok "Up to date" "${pending:-0} pending"; fi
fi

# ---- restic (written by the backup job) --------------------------------------
backup_check() { # file id name maxHours
  local f="$1"
  [ -r "$f" ] || return 0
  local ok at detail age level result
  ok=$(jq -r '.ok' "$f"); at=$(jq -r '.at' "$f"); detail=$(jq -r '.added // .detail // ""' "$f")
  age=$(( ( $(date +%s) - $(date -d "$at" +%s) ) / 3600 ))
  if [ "$ok" != "true" ]; then level=bad; result=Failed
  elif [ "$age" -gt "$4" ]; then level=bad; result="Late (${age} h)"
  else level=ok; result=OK; fi
  add_check "$2" "$3" "$level" "$result" "$detail" "$at"
}
backup_check "${RESTIC_STATUS:-/var/lib/restic/last.json}" restic-backup "restic backup" 26
backup_check "${RESTIC_CHECK_STATUS:-/var/lib/restic/check.json}" restic-check "restic repository check" 192

# ---- HTTPS certificate -------------------------------------------------------
if [ -n "${CERT_HOST:-}" ] && command -v openssl >/dev/null; then
  end=$(echo | timeout 5 openssl s_client -connect "$CERT_HOST:443" -servername "$CERT_HOST" 2>/dev/null | openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2)
  if [ -n "$end" ]; then
    days=$(( ( $(date -d "$end" +%s) - $(date +%s) ) / 86400 ))
    if [ "$days" -lt 7 ]; then add_check tls-cert "HTTPS certificate" bad "Expiring" "in $days d"
    elif [ "$days" -lt 20 ]; then add_check tls-cert "HTTPS certificate" warn "Renew soon" "in $days d"
    else add_check tls-cert "HTTPS certificate" ok "Valid" "expires in $days d"; fi
  fi
fi

# ---- Write -------------------------------------------------------------------
jq -n --arg host "$(hostname)" --arg at "$NOW" \
  --argjson cpu "$cpu" --argjson memUsed "$((mem_total - mem_avail))" --argjson memTotal "$mem_total" \
  --argjson temp "$temp" --argjson gpu "$gpu" --argjson uptime "$uptime_s" --argjson hist "$cpu_history" \
  --argjson disks "$disks" --argjson drives "$drives" --argjson containers "$containers" --argjson checks "$checks" \
  '{host:$host, generatedAt:$at,
    stats:{cpu:$cpu, ram:{used:$memUsed,total:$memTotal}, temp:$temp, gpu:$gpu, uptime:$uptime, cpuHistory:$hist},
    disks:$disks, drives:$drives, containers:$containers, checks:$checks}' > "$TMP"
chmod 644 "$TMP"
mv "$TMP" "$OUT"
