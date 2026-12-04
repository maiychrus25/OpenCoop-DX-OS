#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
# kc_guard [-e NAME]... command...: runs `$COMPOSE exec -T <-e flags> keycloak command...` with the caller's stdin and stdout untouched and
# ends it after KC_GUARD_SECONDS (default 120). A call that hangs first prints a hang report (issue #254) to stderr; a call that finishes
# in time returns its own exit code and prints nothing extra. The caller sets COMPOSE. No retry. The report never prints an environment.

# The kcadm sub-command words only, never the argument list: "get users", "set-password", "config credentials".
kcg_sub() {
  printf '%s' "$*" | awk '{for(i=1;i<=NF;i++) if($i ~ /kcadm\.sh$/){w=$(i+1); s=""; if(w ~ /^[a-z-]+$/){s=w; v=$(i+2); if(w ~ /^(get|config|create|update|delete)$/ && v ~ /^[a-z-]+$/) s=w" "v} print s; exit}}'
}

# Second lock: hides the value of -p, of any option whose name holds password, secret, token or credential (any case) as `--name value`,
# `--name=value` or `-Dname=value`, and of `NAME=value` without a dash. A filter on text; it never fails the report.
# Not covered: `--name:value`, and quoted values that contain spaces.
kcg_hide_args() {
  local w='([Pp][Aa][Ss][Ss][Ww][Oo][Rr][Dd]|[Ss][Ee][Cc][Rr][Ee][Tt]|[Tt][Oo][Kk][Ee][Nn]|[Cc][Rr][Ee][Dd][Ee][Nn][Tt][Ii][Aa][Ll])'
  sed -E -e "s/(^|[[:space:]])(-p|-{1,2}[A-Za-z0-9_.-]*${w}[A-Za-z0-9_.-]*)([=[:space:]]+)[^[:space:]]+/\\1\\2\\4<hidden>/g" \
    -e "s/(^|[[:space:]])([A-Za-z0-9_.]*${w}[A-Za-z0-9_.]*)=[^[:space:]]+/\\1\\2=<hidden>/g" || true
}

# This file's own line filter on the Keycloak server log: a line that contains password, secret or token (any case) is replaced.
kcg_hide_log() {
  awk 'tolower($0) ~ /password|secret|token/ {print "<line withheld: it names a secret word>"; next} {print}'
}

# True once the report has run for 30 s (KCG_T0 is set where the report starts): the remaining parts are skipped.
kcg_over() { [ $((SECONDS - ${KCG_T0:-$SECONDS})) -ge 30 ]; }

# kcg_part <title> <command...>: one best-effort part of the report, under its own timeout.
kcg_part() {
  local title="$1" limit="${KCG_PART_SECONDS:-8}"; shift
  echo "-- $title"
  if kcg_over; then echo "(skipped: report time budget used)"; return 0; fi
  timeout "$limit" "$@" 2>&1 || echo "(this part failed or timed out: $title)"
}

# What one hung process of the container is waiting on. Reads only status, fd, task stat and wchan; never environ.
kcg_proc_facts() {
  # shellcheck disable=SC2016  # the script runs under sudo: $1 is the pid, $2 the proc root (a test can point it at a fake tree)
  kcg_part "process $1: status, fds, sockets, thread states, wchan of every thread" sudo -n sh -c '
    p="$2/$1"
    # read, not grep: the two real runs printed "State:" with no value; the line is rebuilt as "Key: value" (the real file has a tab and units)
    while IFS= read -r l; do case "$l" in State:*|Threads:*|VmRSS:*) echo "${l%%:*}: $(echo ${l#*:})";; esac; done < "$p/status"
    for n in 0 1 2; do echo "fd $n -> $(readlink "$p/fd/$n")"; done
    echo "open sockets: $(ls -l "$p/fd" | grep -c "socket:")"
    echo "thread states (count per state):"
    cat "$p"/task/*/stat | sed "s/^.*) //" | cut -d" " -f1 | sort | uniq -c
    echo "thread wchan (count per value; pipe_read means waiting for bytes):"
    for t in "$p"/task/*; do cat "$t/wchan"; echo; done | sort | uniq -c' _ "$1" "${KCG_PROC:-/proc}"
}

# shellcheck disable=SC2086  # $COMPOSE is a command with flags, split on purpose
kcg_report() { # sub-command, seconds, where the call's stdout goes
  local pids pid line top
  KCG_T0=$SECONDS
  echo "::group::kcadm hang report (issue #254)"
  echo "-- hung call: kcadm ${1:-unknown}, ran $2 s without finishing"
  echo "-- container processes (docker compose top keycloak)"
  top="$(timeout "${KCG_PART_SECONDS:-8}" $COMPOSE top keycloak 2>/dev/null)" || top=""
  if [ -n "$top" ]; then printf '%s\n' "$top" | kcg_hide_args || true; else echo "(this part failed or timed out: docker compose top)"; fi
  pids="$(printf '%s\n' "$top" | awk 'NR==1{for(i=1;i<=NF;i++) if($i=="PID") c=i; next} c && /kcadm|keycloak-admin-cli/ {print $c}')" || pids=""
  [ -n "$pids" ] || echo "-- no kcadm process found in the container (it never started, or already ended)"
  for pid in $pids; do kcg_proc_facts "$pid"; done
  echo "-- stdout of the call -> ${3:-unknown (no /proc here)}"
  pids="$(printf '%s\n' "$top" | awk 'NR==1{for(i=1;i<=NF;i++) if($i=="PID") c=i; next} c && /java/ && /kcadm|keycloak-admin-cli/ {print $c}')" || pids=""
  for pid in $pids; do
    if kcg_over; then echo "-- thread dump of $pid"; echo "(skipped: report time budget used)"; continue; fi
    line="-- thread dump of $pid requested (kill -3): it goes to the call's own stdout"
    case "${3:-}" in
      /dev/null) line="$line, which is /dev/null, so it is lost" ;;
      pipe:*) line="$line, which goes into the caller's pipe" ;;
    esac
    echo "$line"
    timeout "${KCG_PART_SECONDS:-8}" sudo -n kill -3 "$pid" 2>&1 || echo "(kill -3 failed or sudo is missing)"
    sleep 2
  done
  kcg_part "docker stats (one snapshot)" docker stats --no-stream
  kcg_part "runner memory" free -m
  kcg_part "runner load" uptime
  kcg_part "runner disk" df -h /
  echo "-- last 40 lines of the Keycloak server log"
  if kcg_over; then echo "(skipped: report time budget used)"; else
    { timeout "${KCG_PART_SECONDS:-8}" $COMPOSE logs --tail 40 keycloak 2>&1 || echo "(this part failed or timed out: keycloak log)"; } | kcg_hide_log
  fi
  echo "::endgroup::"
}

# shellcheck disable=SC2086  # $COMPOSE is a command with flags, split on purpose
kc_guard() {
  local eflags=() secs="${KC_GUARD_SECONDS:-120}" sub pid rc=0 i out1 me t0="$SECONDS" guard=()
  while [ "${1:-}" = -e ]; do eflags+=(-e "$2"); shift 2; done
  sub="$(kcg_sub "$*")" || sub=""
  # Evidence runs only: KC_GUARD_FORCE_HANG=<sub-command> replaces that call by a real kcadm that waits at its password prompt for ever.
  if [ -n "${KC_GUARD_FORCE_HANG:-}" ] && [ "$sub" = "$KC_GUARD_FORCE_HANG" ]; then
    set -- sh -c 'sleep 600 | /opt/keycloak/bin/kcadm.sh config credentials --server http://localhost:8080 --realm master --user x'
  fi
  # GNU timeout puts the call in its own process group and signals all of it: the docker CLI runs compose as a child that a plain kill of
  # the CLI would leave behind with the caller's pipes open. The outer limit caps everything. Without timeout (macOS) the call runs directly.
  if command -v timeout >/dev/null 2>&1; then guard=(timeout -k 10 "$((secs + 60))"); fi
  # <&0 keeps the caller's stdin: a background job otherwise gets /dev/null.
  ${guard[@]+"${guard[@]}"} $COMPOSE exec -T ${eflags[@]+"${eflags[@]}"} keycloak "$@" <&0 &
  pid=$!
  for ((i = 0; i < secs * 10; i++)); do kill -0 "$pid" 2>/dev/null || break; sleep 0.1; done
  if ! kill -0 "$pid" 2>/dev/null; then wait "$pid" || rc=$?; return "$rc"; fi
  me="${BASHPID:-$$}" # taken here: inside $( ) BASHPID is the subshell, whose fd 1 is the capture pipe
  out1="$(readlink "/proc/$me/fd/1" 2>/dev/null)" || out1=""
  kcg_report "$sub" "$((SECONDS - t0))" "$out1" >&2 || true
  echo "::error::kcadm did not finish in $secs s (issue #254): ${sub:-unknown}" >&2
  kill -TERM "$pid" 2>/dev/null || true
  for ((i = 0; i < 150; i++)); do kill -0 "$pid" 2>/dev/null || break; sleep 0.1; done
  # timeout leaves the group when the CLI is gone: a compose plugin that ignored TERM is ended here (no group without timeout: harmless).
  kill -KILL -- "-$pid" 2>/dev/null || true
  kill -KILL "$pid" 2>/dev/null || true
  wait "$pid" 2>/dev/null || true
  return 124
}
