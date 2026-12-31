# CyberNet Projects malware scanner

The scanner accepts authenticated raw PDF and ZIP bytes at `POST /scan`. It checks a server-only bearer key, exact content type, type-specific size, declared and actual body size, and SHA-256 before calling the real ClamAV daemon. A clean or infected verdict is returned only for ClamAV's `OK` or `FOUND` response. Invalid authentication returns 401; unavailable or invalid scanner responses fail closed. The existing application upload routes keep uploads quarantined until a digest-matched clean response is verified.

| Upload | API content type | Maximum size |
| --- | --- | ---: |
| Student Admin project instructions | `application/pdf` | 10 MiB |
| Student project submission | `application/zip` | 50 MiB |

## Local Docker setup

The local app URL is `http://127.0.0.1:4319/scan`. The key is read from the project root `.env.local`; keep it out of images and source control.

From `scanner/`:

```powershell
docker compose --env-file ..\.env.local -f compose.yaml -f compose.local.yaml up -d --build
docker compose --env-file ..\.env.local -f compose.yaml -f compose.local.yaml ps
```

The official ClamAV 1.5 image runs `clamd` and `freshclam`; `FRESHCLAM_CHECKS=4` requests four daily update checks. `/var/lib/clamav` is a persistent named volume. The ClamAV and scanner API ports are never published by the production compose file. Local mode binds the API to loopback only.

## AWS EC2 production configuration

This repository prepares the stack but does not create AWS resources. Create a dedicated Linux EC2 host only after approving its cost. A concrete starting size is `t3.xlarge` (4 vCPU, 16 GiB RAM), with an encrypted 30 GiB gp3 root EBS volume. ClamAV reserves 4 GiB and its container limit is 5 GiB to allow signature reload headroom. Check `t3.xlarge` pricing and CPU-credit behavior for the selected region before launch; use an equivalent non-burstable 4-vCPU/16-GiB instance if sustained scans are expected. Do not use a 2 GiB instance.

### 1. Create the host and network boundary

1. Choose the Ubuntu Server 24.04 LTS AMI and `t3.xlarge` (4 vCPU, 16 GiB RAM). Allocate an Elastic IP if a stable address is needed; review current regional charges before allocating it.
2. Create a security group with inbound TCP 80 and 443 from the internet. Restrict SSH (TCP 22) to your current trusted IP, or use AWS Systems Manager Session Manager and leave SSH closed. Keep all other inbound ports closed.
3. Keep outbound DNS, HTTPS and HTTP available so Docker can pull images, FreshClam can update definitions, and Caddy can obtain/renew TLS certificates.
4. Attach an encrypted gp3 EBS volume with at least 30 GiB and enable deletion protection/backups according to your policy. Do not store uploaded project files on this host.
5. Install Docker Engine and Compose from Docker's official apt repository. Keep the host patched and enable automatic security updates:

```sh
sudo apt-get update
sudo apt-get install -y ca-certificates curl
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
sudo tee /etc/apt/sources.list.d/docker.sources >/dev/null <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: $(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}")
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
sudo docker run --rm hello-world
```

### 2. Point DNS and prepare deployment files

Create an `A` record `scanner.cncareers.me` pointing to the EC2 Elastic IP and set TTL to 300 seconds. Do not proxy this record through a CDN until the provider's upload-size and request-timeout behavior has been confirmed. Wait for public DNS resolution before starting Caddy so ACME can issue a certificate.

Copy the `scanner/` directory to `/opt/cybernet-scanner/` on EC2. The fresh production config generated on the workstation is stored outside OneDrive at `%LOCALAPPDATA%\CyberNetCareers\scanner\.env.production`; it contains a new random key, separate from `.env.local`. Transfer it over SSH/SCP to `/opt/cybernet-scanner/.env.production`, then run `sudo chown root:root /opt/cybernet-scanner/.env.production && sudo chmod 600 /opt/cybernet-scanner/.env.production`. Never put either env file in Git or a Docker build context. If provisioning from another workstation, use the tracked `production.env.example` only as a shape template and generate an independent random key with a secure secret manager.

If creating the EC2 file manually instead of transferring the generated one, run from the scanner directory:

```sh
umask 077
cp production.env.example .env.production
```

Edit `.env.production` in a secure terminal or secret manager. Keep `SCANNER_HOSTNAME=scanner.cncareers.me`. Replace the API key placeholder with a cryptographically random value of at least 32 characters (the app accepts 32–512 characters). Use one secret value in both the host and Vercel; do not put it in shell history, Git, an image, or a ticket. The included example has no real secret. Confirm permissions with `stat -c '%a %n' .env.production` and keep it `600`.

Build and start the stack:

```sh
docker compose --env-file .env.production -f compose.yaml -f compose.production.yaml config --quiet
docker compose --env-file .env.production -f compose.yaml -f compose.production.yaml up -d --build
docker compose --env-file .env.production -f compose.yaml -f compose.production.yaml ps
```

`config --quiet` validates the compose merge without printing interpolated secrets. Compose applies restart policies, health checks, CPU/memory/PID limits, read-only API/Caddy root filesystems, dropped API capabilities, private networks, persistent ClamAV definitions and Caddy certificate storage. `clamd.conf` sets a 55 MiB stream ceiling and 50 MiB file ceiling. Only Caddy publishes ports 80/443; never open 3310 or 4319 in the security group. The 5 GiB ClamAV container limit includes headroom for database reloads; monitor host memory and raise it only with sufficient EC2 memory.

### 3. Configure Vercel server-only variables

In the Vercel project, add these variables to **Production** (and Preview only if Preview is intentionally allowed to access this scanner):

```text
PROJECT_MALWARE_SCANNER_URL=https://scanner.cncareers.me/scan
PROJECT_MALWARE_SCANNER_API_KEY=<the same random secret configured on EC2>
```

Do not prefix either variable with `NEXT_PUBLIC_`. Set them using Vercel's encrypted environment variable UI/CLI secret input. Redeploy the Vercel application after saving them. The API key is never returned by health checks or logs. Until the host is deployed, HTTPS is healthy, and Vercel has these values, the application's “Secure uploads are paused” state is expected and fail-closed.

### 4. Verify before enabling uploads

On EC2, check service health and logs without printing the env file:

```sh
docker compose --env-file .env.production -f compose.yaml -f compose.production.yaml ps
docker compose --env-file .env.production -f compose.yaml -f compose.production.yaml logs --tail=100 clamav scanner-api caddy
curl --fail https://scanner.cncareers.me/healthz
```

Health returns 200 only when the API can ping ClamAV. Confirm the API key is not passed on a command line or in a logged request. From a trusted environment, inject the Vercel URL and key from your secret manager into the process environment, then run `node tests/project-scanner-live.mjs`. That test sends a generated valid PDF and ZIP, standard EICAR test bytes labeled PDF and ZIP, an invalid key, and a health request. It prints no key. Only proceed if clean files return `clean`, EICAR returns `infected`, the invalid key is rejected, and health is 200. EICAR is a harmless antivirus test string, not live malware.

For outage/fail-closed behavior, temporarily stop ClamAV only in a planned maintenance window and run the downtime test using a local isolated scanner. Do not run the live test against production while intentionally disabling its scanner. Restore the service and check health before reopening uploads.

## Operations and rotation

- Keep `clamav/clamav:1.5` on its supported feature line and rebuild/pull patched images on a maintenance cadence; review ClamAV release/EOL notices first.
- Check `freshclam` logs and definition timestamps regularly. The named `clamav-database` volume persists signatures across container replacement. Back it up with Docker-consistent volume procedures.
- Back up the named `caddy-data` and `caddy-config` volumes. Do not delete them during routine upgrades because they contain certificate state.
- Monitor EC2 memory, disk, CPU and `docker compose ... ps`; retain JSON log rotation. An unhealthy or unavailable scanner makes project uploads fail closed.
- Rotate the bearer key by setting a new random value on EC2 and Vercel, then recreate the scanner and redeploy the app in a coordinated maintenance window. Never log or paste the key into chat.
- Restrict EC2 and Vercel environment access to authorized operators. The API bearer key is server-side authentication; it is not a substitute for TLS or host firewall rules.
