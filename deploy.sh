# Run from the repo: ssh argroup-vps 'bash -s' < deploy.sh
# Any step that fails stops here, before the running site is touched.
set -e
cd /var/www/callcenter-crm-v2
git fetch -q origin && git reset -q --hard origin/main
git log -1 --format='%h %s'
pnpm install --frozen-lockfile >/tmp/mv-deploy.log 2>&1 || { tail -20 /tmp/mv-deploy.log; exit 1; }
pnpm --filter @crm/shared build >/tmp/mv-deploy.log 2>&1 || { tail -20 /tmp/mv-deploy.log; exit 1; }

# The web app is built beside the running one: building over it gave people errors for a minute or two
cd apps/web
rm -rf .next-new .next/types && mkdir .next-new   # types of pages removed since would stop the build
if [ -d .next/cache ]; then cp -r .next/cache .next-new/cache; fi
NEXT_DIST_DIR=.next-new npx next build >/tmp/mv-deploy.log 2>&1 || { tail -30 /tmp/mv-deploy.log; exit 1; }
test -f .next-new/BUILD_ID
# Tabs that are still open ask for the old build's files: keep them for a week
cp -rnp .next/static/. .next-new/static/ || true
find .next-new/static -type f -mtime +7 -delete
echo "web built"

cd ../api
npx prisma generate >/tmp/mv-deploy.log 2>&1 || { tail -20 /tmp/mv-deploy.log; exit 1; }
npx prisma migrate deploy >/tmp/mv-deploy.log 2>&1 || { tail -20 /tmp/mv-deploy.log; exit 1; }
tail -1 /tmp/mv-deploy.log
rm -rf dist tsconfig.tsbuildinfo
npx nest build
echo "api built"

cd ../web
rm -rf .next-old && mv .next .next-old && mv .next-new .next
pm2 restart metavoice-api metavoice-web >/dev/null
echo restarted
sleep 8
curl -s -o /dev/null -w 'web %{http_code}\n' http://localhost:3100/login
curl -s -o /dev/null -w 'api %{http_code}\n' http://localhost:4100/api/interviews
pm2 logs metavoice-api --err --lines 5 --nostream 2>/dev/null | tail -4 | cut -c1-200
