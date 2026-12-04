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

# Second lock: hides the value of -p and of any option whose name holds password, secret, token or credential (any case), as
# `--name value`, `--name=value` or `-Dname=value`. A filter on text; it never fails the report.
kcg_hide_args() {
  local w='([Pp][Aa][Ss][Ss][Ww][Oo][Rr][Dd]|[Ss][Ee][Cc][Rr][Ee][Tt]|[Tt][Oo][Kk][Ee][Nn]|[Cc][Rr][Ee][Dd][Ee][Nn][Tt][Ii][Aa][Ll])'
  sed -E "s/(^|[[:space:]])(-p|-{1,2}[A-Za-z0-9_.-]*${w}[A-Za-z0-9_.-]*)([=[:space:]]+)[^[:space:]]+/\\1\\2\\4<hidden>/g" || true
}

# Server log lines that mention a secret word are replaced, as the job's own log scrub does for its logs.
kcg_hide_log() {
  awk 'tolower($0) ~ /password|secret|token/ {print "<line withheld: it names a secret word>"; next} {print}'
}

# kcg_part <title> <command...>: one best-effort part of the report, under its own timeout.
kcg_part() {
  local title="$1" limit="${KCG_PART_SECONDS:-8}"; shift
  echo "-- $title"
  timeout "$limit" "$@" 2>&1 || echo "(this part failed or timed out: $title)"
}

# What one hung process of the container is waiting on. Reads only status, fd, task stat and wchan; never environ.
kcg_proc_facts() {
  # shellcheck disable=SC2016  # the script runs under sudo, $1 is the pid
  kcg_part "process $1: status, fds, sockets, thread states, wchan" sudo -n sh -c '
    grep -E "^(State|Threads|VmRSS):" /proc/$1/status
    for n in 0 1 2; do echo "fd $n -> $(readlink /proc/$1/fd/$n)"; done
    echo "open sockets: $(ls -l /proc/$1/fd | grep -c "socket:")"
    echo "thread states (count per state):"
    cat /proc/$1/task/*/stat | sed "s/^.*) //" | cut -d" " -f1 | sort | uniq -c
    echo "wchan: $(cat /proc/$1/wchan)"' _ "$1"
}

# shellcheck disable=SC2086  # $COMPOSE is a command with flags, split on purpose
kcg_report() { # sub-command, seconds, where the call's stdout goes
  local pids pid line top
  echo "::group::kcadm hang report (issue #254)"
  echo "-- hung call: kcadm ${1:-unknown}, ran $2 s without finishing"
  kcg_part "container processes (docker compose top keycloak)" $COMPOSE top keycloak | kcg_hide_args || true
  top="$(timeout 8 $COMPOSE top keycloak 2>/dev/null)" || top=""
  pids="$(printf '%s\n' "$top" | awk 'NR==1{for(i=1;i<=NF;i++) if($i=="PID") c=i; next} c && /kcadm|keycloak-admin-cli/ {print $c}')" || pids=""
  [ -n "$pids" ] || echo "-- no kcadm process found in the container (it never started, or already ended)"
  for pid in $pids; do kcg_proc_facts "$pid"; done
  echo "-- stdout of the call -> ${3:-unknown (no /proc here)}"
  pids="$(printf '%s\n' "$top" | awk 'NR==1{for(i=1;i<=NF;i++) if($i=="PID") c=i; next} c && /java/ && /kcadm|keycloak-admin-cli/ {print $c}')" || pids=""
  for pid in $pids; do
    line="-- thread dump of $pid requested (kill -3): it goes to the call's own stdout"
    case "${3:-}" in
      /dev/null) line="$line, which is /dev/null, so it is lost" ;;
      pipe:*) line="$line, which goes into the caller's pipe" ;;
    esac
    echo "$line"
    timeout 8 sudo -n kill -3 "$pid" 2>&1 || echo "(kill -3 failed or sudo is missing)"
    sleep 2
  done
  kcg_part "docker stats (one snapshot)" docker stats --no-stream
  kcg_part "runner memory" free -m
  kcg_part "runner load" uptime
  kcg_part "runner disk" df -h /
  echo "-- last 40 lines of the Keycloak server log"
  { timeout 8 $COMPOSE logs --tail 40 keycloak 2>&1 || echo "(this part failed or timed out: keycloak log)"; } | kcg_hide_log
  echo "::endgroup::"
}

# shellcheck disable=SC2086  # $COMPOSE is a command with flags, split on purpose
kc_guard() {
  local eflags=() secs="${KC_GUARD_SECONDS:-120}" sub pid rc=0 i out1 me
  while [ "${1:-}" = -e ]; do eflags+=(-e "$2"); shift 2; done
  sub="$(kcg_sub "$*")" || sub=""
  # Evidence runs only: KC_GUARD_FORCE_HANG=<sub-command> replaces that call by a sleep inside the container.
  if [ -n "${KC_GUARD_FORCE_HANG:-}" ] && [ "$sub" = "$KC_GUARD_FORCE_HANG" ]; then set -- sh -c 'sleep 600' kcadm.sh; fi
  SECONDS=0
  # <&0 keeps the caller's stdin: a background job otherwise gets /dev/null.
  $COMPOSE exec -T ${eflags[@]+"${eflags[@]}"} keycloak "$@" <&0 &
  pid=$!
  for ((i = 0; i < secs * 10; i++)); do kill -0 "$pid" 2>/dev/null || break; sleep 0.1; done
  if ! kill -0 "$pid" 2>/dev/null; then wait "$pid" || rc=$?; return "$rc"; fi
  me="${BASHPID:-$$}" # taken here: inside $( ) BASHPID is the subshell, whose fd 1 is the capture pipe
  out1="$(readlink "/proc/$me/fd/1" 2>/dev/null)" || out1=""
  kcg_report "$sub" "$SECONDS" "$out1" >&2 || true
  echo "::error::kcadm did not finish in $secs s (issue #254): ${sub:-unknown}" >&2
  kill -TERM "$pid" 2>/dev/null || true
  for ((i = 0; i < 100; i++)); do kill -0 "$pid" 2>/dev/null || break; sleep 0.1; done
  kill -KILL "$pid" 2>/dev/null || true
  wait "$pid" 2>/dev/null || true
  return 124
}
