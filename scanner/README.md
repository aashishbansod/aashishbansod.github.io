# Project malware scanner

The API accepts only authenticated raw PDF and ZIP bytes at `POST /scan`. It verifies the bearer token, exact content type, size, and SHA-256 before sending the stream to ClamAV. Only ClamAV `OK` and `FOUND` results become HTTP 200 clean/infected verdicts. Invalid auth returns 401; unavailable ClamAV returns 503. The app's existing upload handlers keep files quarantined unless the digest-matched result is clean.

## Local Docker setup

The local app URL is `http://127.0.0.1:4319/scan`. The key is read from the root `.env.local`; do not put that file into an image or source control.

From this directory, run:

```powershell
docker compose --env-file ..\.env.local -f compose.yaml -f compose.local.yaml up -d --build
docker compose --env-file ..\.env.local -f compose.yaml -f compose.local.yaml ps
```

The official ClamAV image starts `clamd` and `freshclam`. Freshclam obtains a full definition set on first start and checks daily; a persistent named volume keeps definitions across container recreation. ClamAV is not published on a host port. The scanner API binds only to loopback for local development.

## Production on a scanner host

Deploy the scanner stack on a separate Linux Docker host with a stable public IP, at least 2 GiB RAM reserved for ClamAV, persistent Docker volumes, and DNS for a dedicated scanner hostname. Keep the application key in the host's deployment secret store as `PROJECT_MALWARE_SCANNER_API_KEY` and set `SCANNER_HOSTNAME` in that same secret/config store. Point the hostname's A/AAAA records at the scanner host and allow inbound TCP 80/443 for Caddy ACME and HTTPS. Do not publish port 3310 or 4319.

Run from this directory with the environment values supplied by the deployment secret store:

```sh
docker compose -f compose.yaml -f compose.production.yaml up -d --build
docker compose -f compose.yaml -f compose.production.yaml ps
```

Set Vercel's server-only `PROJECT_MALWARE_SCANNER_URL` to `https://<scanner-hostname>/scan` and set `PROJECT_MALWARE_SCANNER_API_KEY` to the exact same generated secret. Configure them for Preview/Production as appropriate, then redeploy the Vercel application. Never use a `NEXT_PUBLIC_` key. The Vercel host must be able to make outbound HTTPS requests to the scanner hostname.

Check `https://<scanner-hostname>/healthz`; it returns 200 only while the API can ping ClamAV. Use the EICAR regression procedure in the project scanner documentation to verify malicious detection after deployment. Keep the host and ClamAV image patched, monitor `docker compose logs clamav scanner-api caddy`, back up the named database volume, and rotate the API key in the host secret store and Vercel together.

For a post-deployment live check, inject the production URL and key into the local process from your secret manager (without saving them to source control) and run `node tests/project-scanner-live.mjs`. It scans a valid PDF, a valid ZIP, EICAR bytes labeled as both supported types, an invalid key, and the health endpoint. The test does not print the key.
