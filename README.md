# Water-Billing-System-Frontend

Expo / React Native mobile app for meter readers, backed by the Django REST API in `Water-Billing-System`.

## Local development

Install dependencies and start Expo:

```bash
npm install
npm start
```

### API configuration (`EXPO_PUBLIC_API_URL`)

By default (`lib/config.ts`), the app falls back to:

```env
EXPO_PUBLIC_API_URL=http://10.0.2.2:8000/api/v1
```

- **Android emulator:** `10.0.2.2` maps to the host machine's loopback (`127.0.0.1`). Use the default or copy `.env.example` to `.env` as-is.
- **Physical device with Expo Go:** `10.0.2.2` is unreachable from a phone. Configure your machine's LAN IPv4 address instead:
  1. Copy `.env.example` to a local `.env` file in this repository.
  2. Set:
     ```env
     EXPO_PUBLIC_API_URL=http://<developer-machine-lan-ip>:8000/api/v1
     ```
     Find `<developer-machine-lan-ip>` with `ipconfig` (Windows) or `ip addr` / `ifconfig` (macOS/Linux).
  3. Keep the phone and development computer on the same Wi-Fi network.
  4. **Restart Expo** (`Ctrl+C`, then `npm start`) whenever `EXPO_PUBLIC_API_URL` changes so Metro reloads the inlined value.

> **Important:** `.env` is local-only and gitignored. Because `EXPO_PUBLIC_*` variables are inlined into the JavaScript bundle, never put secrets, tokens, or credentials in `.env`, and never commit `.env`.

### Backend setup for physical devices

In the sibling `Water-Billing-System` checkout:

1. Start the server bound to all interfaces so devices on the LAN can reach it:
   ```bash
   python manage.py runserver 0.0.0.0:8000
   ```
2. Add `<developer-machine-lan-ip>` to `ALLOWED_HOSTS` in `config/settings/development.py` (which defaults to `["localhost", "127.0.0.1"]`).
3. Allow inbound TCP port `8000` through the host firewall if required.

## Verification

- Typecheck, lint, and tests: `npm run typecheck && npm run lint && npm test`
- Android offline E2E release gate: see [docs/ANDROID_E2E.md](docs/ANDROID_E2E.md)
