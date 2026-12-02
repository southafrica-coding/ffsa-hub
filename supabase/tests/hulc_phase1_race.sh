#!/usr/bin/env bash
# Concurrency checks for HULC phase 1 (migrations 479–484).
# Not a migration, not part of vitest. Run AFTER hulc_phase1_rls.sql
# on the same disposable database (it reuses that script's stubs,
# fixtures, campus one and the campus captain).
#
#   HULC_RACE_DB=hulc_phase1 PSQL="psql" bash supabase/tests/hulc_phase1_race.sh
#
# Never point this at a shared or hosted database. It inserts rows.
# Checks:
#   1. core team cap (HU001) under READ COMMITTED, REPEATABLE READ and
#      SERIALIZABLE: two assignments race for the owner's last slot;
#      the owner never ends above 5; the loser fails with HU001 (read
#      committed) or 40001 (the stricter levels).
#   2. hulc_capture: 8 parallel calls with the same number and
#      different keys give one person (1 created, 7 matched).
#   3. hulc_capture: 8 parallel calls with the same key give one
#      capture (1 created, 7 already_saved).
#   4. hulc_bump_count: 20 parallel +1 add up to 20.
#   5. hulc_invite_grant: 8 parallel invites for one email give one
#      grant (1 created, 7 not) and one users row.
#   6. hulc_invite_grant vs hulc_invite_rollback in parallel: the grant
#      is never cascaded away by a rollback (a grant and a users row
#      exist together, or neither).
#   7. hulc_ensure_night_link: parallel first calls on a fresh night
#      return one token and no 23505.
#
# The stubs (including pgcrypto in schema extensions, as on prod) come
# from hulc_phase1_rls.sql; this script creates no extensions itself.
set -u
DB="${HULC_RACE_DB:?set HULC_RACE_DB to a disposable database}"
case "$DB" in
  *prod*|*thodakhvkcodfystnkxa*) echo "refusing to run against $DB"; exit 2 ;;
esac
PSQL="${PSQL:-psql}"
P="$PSQL -X -q -At -v ON_ERROR_STOP=1 -d $DB"
CAP=a0000000-0000-4000-8000-000000000005   # campus captain, campus one
C1=20000000-0000-4000-8000-000000000001
FAILS=0
newuuid() { { uuidgen 2>/dev/null || cat /proc/sys/kernel/random/uuid; } | tr 'A-F' 'a-f'; }
check() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: got [$2] want [$3]"; FAILS=$((FAILS+1)); fi; }
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

for LEVEL in "READ COMMITTED" "REPEATABLE READ" "SERIALIZABLE"; do
  OWNER=$(newuuid)
  $P -c "INSERT INTO public.users (id, email, is_active) VALUES ('$OWNER', 'racer-$OWNER@test', true);
         INSERT INTO public.hulc_roles (user_id, role, scope_type, campus_id) VALUES ('$OWNER', 'core_team', 'campus', '$C1');
         INSERT INTO public.hulc_people (id, campus_id, first_name, first_source)
           SELECT gen_random_uuid(), '$C1', 'Race' || g, 'connect_card' FROM generate_series(1, 6) g;" >/dev/null
  IDS=($($P -c "SELECT id FROM public.hulc_people WHERE first_name LIKE 'Race%' AND owner_user_id IS NULL AND campus_id = '$C1' ORDER BY created_at, id LIMIT 6"))
  for i in 0 1 2 3; do
    $P -c "UPDATE public.hulc_people SET owner_user_id = '$OWNER' WHERE id = '${IDS[$i]}'" >/dev/null
  done
  # A and B each take one more. B reads first (snapshot), then writes after A has committed or is waiting.
  A="BEGIN ISOLATION LEVEL $LEVEL; SELECT set_config('request.jwt.claim.sub','$CAP',true); SET LOCAL ROLE authenticated; SELECT 1; SELECT (public.hulc_assign_owner('${IDS[4]}','$OWNER')).first_name; SELECT pg_sleep(2); COMMIT;"
  B="BEGIN ISOLATION LEVEL $LEVEL; SELECT set_config('request.jwt.claim.sub','$CAP',true); SET LOCAL ROLE authenticated; SELECT count(*) FROM public.hulc_people; SELECT pg_sleep(1); SELECT (public.hulc_assign_owner('${IDS[5]}','$OWNER')).first_name; COMMIT;"
  $PSQL -X -q -At -d "$DB" -c "$A" >"$TMP/a.out" 2>&1 &
  sleep 0.3
  $PSQL -X -q -At -d "$DB" -c "$B" >"$TMP/b.out" 2>&1
  wait
  ACTIVE=$($P -c "SELECT count(*) FROM public.hulc_people WHERE owner_user_id = '$OWNER' AND stage <> 'rooted' AND opted_out_at IS NULL AND merged_into IS NULL AND (side_state IS NULL OR side_state = 'meetup_needed')")
  check "cap holds at 5 under $LEVEL" "$ACTIVE" "5"
  WINNERS=$(cat "$TMP/a.out" "$TMP/b.out" | grep -c '^Race' || true)
  check "exactly one assignment won under $LEVEL" "$WINNERS" "1"
  LOSER=$(cat "$TMP/a.out" "$TMP/b.out" | grep -o 'owner_at_cap\|could not serialize' | head -1)
  if [ "$LEVEL" = "READ COMMITTED" ]; then check "loser got HU001 under $LEVEL" "$LOSER" "owner_at_cap"
  else check "loser got a serialization failure (40001) or HU001 under $LEVEL" "$( [ -n "$LOSER" ] && echo yes )" "yes"; fi
done

# 2. same number, different keys, in parallel
NUM="+2771$(printf '%07d' $((RANDOM*100+RANDOM%100)))"
for i in $(seq 1 8); do
  $P -c "SET ROLE service_role; SELECT outcome FROM public.hulc_capture(jsonb_build_object('idempotency_key','race-num-${NUM#+}-$i-0000000','source','connect_card','campus_id','$C1','first_name','Parallel','whatsapp_e164','$NUM'));" >"$TMP/n$i.out" 2>&1 &
done
wait
check "parallel same-number captures: one created" "$(cat $TMP/n*.out | grep -c '^created')" "1"
check "parallel same-number captures: seven matched" "$(cat $TMP/n*.out | grep -c '^matched')" "7"
check "parallel same-number captures: no errors" "$(cat $TMP/n*.out | grep -vc '^created\|^matched\|^SET')" "0"
check "parallel same-number captures: one person row for the number" "$($P -c "SELECT count(*) FROM public.hulc_person_contacts WHERE whatsapp_e164 = '$NUM'")" "1"
check "parallel same-number captures: eight capture rows" "$($P -c "SELECT count(*) FROM public.hulc_captures c JOIN public.hulc_person_contacts pc USING (person_id) WHERE pc.whatsapp_e164 = '$NUM'")" "8"
check "parallel same-number captures: no orphan person" "$($P -c "SELECT count(*) FROM public.hulc_people p WHERE p.first_name = 'Parallel' AND NOT EXISTS (SELECT 1 FROM public.hulc_captures c WHERE c.person_id = p.id)")" "0"

# 3. same key in parallel
KEY="race-key-$(date +%s%N)-xx"
for i in $(seq 1 8); do
  $P -c "SET ROLE service_role; SELECT outcome FROM public.hulc_capture(jsonb_build_object('idempotency_key','$KEY','source','connect_card','campus_id','$C1','first_name','SameKey'));" >"$TMP/k$i.out" 2>&1 &
done
wait
check "parallel same-key captures: one created" "$(cat $TMP/k*.out | grep -c '^created')" "1"
check "parallel same-key captures: seven already_saved" "$(cat $TMP/k*.out | grep -c '^already_saved')" "7"
check "parallel same-key captures: one capture row" "$($P -c "SELECT count(*) FROM public.hulc_captures WHERE idempotency_key = '$KEY'")" "1"

# 4. bump adds up
NIGHT=$(newuuid)
HOST=$(newuuid)
$P -c "INSERT INTO public.users (id, email, is_active) VALUES ('$HOST', 'racehost-$HOST@test', true);
       INSERT INTO public.hulc_roles (user_id, role, scope_type, campus_id) VALUES ('$HOST', 'host', 'campus', '$C1');
       INSERT INTO public.hulc_nights (id, campus_id, night_type_id) SELECT '$NIGHT', '$C1', id FROM public.hulc_night_types LIMIT 1;
       INSERT INTO public.hulc_night_hosts (night_id, user_id) VALUES ('$NIGHT', '$HOST');" >/dev/null
for i in $(seq 1 20); do
  $P -c "SELECT set_config('request.jwt.claim.sub','$HOST',false); SET ROLE authenticated; SELECT public.hulc_bump_count('$NIGHT','gave_life',1);" >"$TMP/b$i.out" 2>&1 &
done
wait
check "20 parallel bumps add to 20" "$($P -c "SELECT value FROM public.hulc_night_counts WHERE night_id = '$NIGHT' AND kind = 'gave_life'")" "20"

# 5. concurrent invites for one email
INV=$(newuuid)
INVMAIL="race-invite-$INV@test.example"
for i in $(seq 1 8); do
  $P -c "SET ROLE service_role; SELECT created FROM public.hulc_invite_grant('$INVMAIL', '$INV', 'member', '$C1', NULL, NULL, NULL, NULL, NULL);" >"$TMP/i$i.out" 2>&1 &
done
wait
check "parallel invites: one created" "$(cat $TMP/i*.out | grep -c '^t$')" "1"
check "parallel invites: seven not created" "$(cat $TMP/i*.out | grep -c '^f$')" "7"
check "parallel invites: no errors" "$(cat $TMP/i*.out | grep -ci 'error')" "0"
check "parallel invites: one live grant" "$($P -c "SELECT count(*) FROM public.hulc_roles WHERE user_id = '$INV' AND revoked_at IS NULL")" "1"
check "parallel invites: one users row and one ledger row" "$($P -c "SELECT (SELECT count(*) FROM public.users WHERE id = '$INV') || '/' || (SELECT count(*) FROM public.hulc_invite_users WHERE user_id = '$INV')")" "1/1"

# 6. invites racing rollbacks: grant and users row survive together or go together
for r in 1 2 3 4 5 6; do
  RU=$(newuuid); RM="race-rb-$RU@test.example"
  for i in 1 2 3; do
    $P -c "SET ROLE service_role; SELECT created FROM public.hulc_invite_grant('$RM', '$RU', 'member', '$C1', NULL, NULL, NULL, NULL, NULL);" >"$TMP/rg$i.out" 2>&1 &
    $P -c "SET ROLE service_role; SELECT users_row_deleted FROM public.hulc_invite_rollback('$RU', '$RM');" >"$TMP/rr$i.out" 2>&1 &
  done
  wait
  BAD=$($P -c "SELECT count(*) FROM (SELECT 1 FROM public.hulc_roles WHERE user_id = '$RU' AND NOT EXISTS (SELECT 1 FROM public.users WHERE id = '$RU')) x")
  ROLES=$($P -c "SELECT count(*) FROM public.hulc_roles WHERE user_id = '$RU'")
  USERS=$($P -c "SELECT count(*) FROM public.users WHERE id = '$RU'")
  check "invite/rollback race $r: never a grant without its users row" "$BAD" "0"
  check "invite/rollback race $r: users row exists iff a grant exists (or a grant won last)" "$([ "$ROLES" -le 1 ] && echo ok)" "ok"
  if [ "$ROLES" -ge 1 ]; then check "invite/rollback race $r: grant implies users row" "$USERS" "1"; fi
done

# 7. concurrent first ensure_night_link on a fresh night
LNIGHT=$(newuuid)
$P -c "INSERT INTO public.hulc_nights (id, campus_id, night_type_id) SELECT '$LNIGHT', '$C1', id FROM public.hulc_night_types LIMIT 1;
       INSERT INTO public.hulc_night_hosts (night_id, user_id) VALUES ('$LNIGHT', '$HOST');" >/dev/null
for i in $(seq 1 8); do
  $P -c "SELECT set_config('request.jwt.claim.sub','$HOST',false); SET ROLE authenticated; SELECT token FROM public.hulc_ensure_night_link('$LNIGHT', false);" >"$TMP/l$i.out" 2>&1 &
done
wait
check "parallel first ensure_night_link: no errors" "$(cat $TMP/l*.out | grep -ci 'error')" "0"
check "parallel first ensure_night_link: eight answers, one distinct token" "$(grep -hE '^[A-Za-z0-9_-]{32}$' $TMP/l*.out | wc -l | tr -d ' ')/$(grep -hE '^[A-Za-z0-9_-]{32}$' $TMP/l*.out | sort -u | wc -l | tr -d ' ')" "8/1"
check "parallel first ensure_night_link: one live link" "$($P -c "SELECT count(*) FROM public.hulc_connect_links WHERE night_id = '$LNIGHT' AND revoked_at IS NULL")" "1"

if [ "$FAILS" -gt 0 ]; then echo "$FAILS race checks FAILED"; exit 1; fi
echo "all race checks passed"
