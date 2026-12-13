# Turning on the Cloudflare proxy (orange cloud)

Do these steps in this order. Each step is reversible.

## Why the order matters

Caddy gets the certificate today with TLS-ALPN or HTTP-01. Both need port 443 or 80
to reach Caddy directly. When the Cloudflare proxy is on, Cloudflare holds those
ports, so both challenges fail and the certificate cannot renew. The next renewal
is due before 12 Mar 2027. With the DNS challenge, Caddy proves ownership through
the Cloudflare API instead, so the proxy does not block it.

## Step 1 — make a Cloudflare API token

Cloudflare dashboard → My Profile → API Tokens → Create Token → "Edit zone DNS"
template. Permissions: `Zone → DNS → Edit`. Zone Resources: include
`connecting-rooms.online`. Copy the token. Do not commit it.

## Step 2 — switch the Caddy build and config on the server

```sh
cd /opt/connecting-rooms

# put the token in a file that compose reads (keep it out of git)
echo 'CLOUDFLARE_API_TOKEN=PASTE_TOKEN_HERE' >> .env

# use the DNS-challenge Caddyfile and the Caddy image with the CF plugin
cp deploy/Caddyfile.cloudflare deploy/Caddyfile
# point the caddy service at deploy/Dockerfile.caddy (see step 3 of this doc)
```

`docker-compose.yml` must build the Caddy image instead of pulling the plain one:

```yaml
  caddy:
    build:
      context: .
      dockerfile: deploy/Dockerfile.caddy
    image: connecting-rooms-caddy:cloudflare
    environment:
      DOMAIN: ${DOMAIN}
      CLOUDFLARE_API_TOKEN: ${CLOUDFLARE_API_TOKEN}
```

Then rebuild Caddy only:

```sh
docker compose up -d --build caddy
docker compose logs -f caddy | grep -i "certificate\|error"
```

Wait for `certificate obtained successfully`. The site must still answer on the
current (grey cloud) DNS before you go on.

## Step 3 — set the app to trust two proxy hops

Cloudflare adds one hop before Caddy. Set this in `.env.production` and restart the app:

```sh
TRUST_PROXY=2
```

Without this, every request looks like it comes from one Cloudflare IP, and the
rate limiter treats all users as one person.

## Step 4 — turn on the proxy

Cloudflare → SSL/TLS → Overview → **Full (strict)**.

Cloudflare → DNS → set the proxy (orange cloud) ON for `connecting-rooms.online`
and `www`. AAAA records appear by themselves. Do not create them by hand.

## Step 5 — check

```sh
curl -sI https://connecting-rooms.online/ | grep -i "cf-ray\|server\|cache-control"
curl -s https://connecting-rooms.online/api/health
```

- `cf-ray` header present = traffic goes through Cloudflare.
- `/api/health` returns 200.
- Open a room and send one message = WebSocket works through the proxy.
- Do one OTP login = the webhook login still works.
- `curl -6 https://connecting-rooms.online/` = now answers, because Cloudflare adds IPv6.

## Rollback

Set the orange cloud back to grey for both records, then:

```sh
cd /opt/connecting-rooms
git checkout deploy/Caddyfile
docker compose up -d caddy
```

The old certificate in the `caddy_data` volume is still valid, so the site keeps
serving HTTPS while Caddy goes back to TLS-ALPN.
