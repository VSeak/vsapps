#!/bin/sh
# Builds the three auth email templates that every app on this Supabase project shares. Only Sit Start sends emails
# (Top Out, which had its own half behind {{ if .Data.topout }}, was retired 2026-12-09), so each file is Sit Start's
# email with the paste notes on top. Run from the repo root after changing one, then re-paste:
#   sh supabase-emails/build.sh
# Supabase → Authentication → Emails → Templates: paste each file below into the template of the same name,
# and set its subject to the line under "Subject:" in the file's first comment.
cd "$(dirname "$0")/.." || exit 1
strip() { awk 'done { print; next } /-->/ { done = 1 }' "$1"; }   # drops the file's opening comment
for name in confirm-signup magic-link reset-password; do
  case $name in
    confirm-signup) subject='Sit Start: {{ if .Data.staff }}You'"'"'re Invited{{ else }}Your Training Plan Is Ready{{ end }} 🧗' ;;
    magic-link) subject='Sit Start: {{ if .Data.email_changed_to }}Your Email Was Changed{{ else }}Your Sign-In Link{{ end }} 🧗' ;;
    reset-password) subject='Sit Start: Reset Your Password 🧗' ;;
  esac
  {
    echo "<!-- Supabase → Authentication → Emails → Templates → $name. Made by supabase-emails/build.sh: edit"
    echo "     sitstart/supabase/emails/$name.html instead, then run it again."
    echo "     Subject: $subject -->"
    strip "sitstart/supabase/emails/$name.html"
  } > "supabase-emails/$name.html"
done
echo "Built supabase-emails/*.html"
