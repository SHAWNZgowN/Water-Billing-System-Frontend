# Android offline E2E release gate

The critical device flow is `.maestro/critical-offline-flow.yaml`. It covers:

1. `mobile_e2e` signs in and loads the dedicated worklist.
2. The reader opens `E2E-MOBILE-0001`, records `123.456`, and adds a remark.
3. Airplane mode is enabled before saving, so the app must show `Saved for sync` and `Waiting to sync`.
4. Maestro force-stops and relaunches the app while offline. The queue must survive the process restart.
5. Airplane mode is disabled, the reader signs in again, and the queue retries automatically.
6. History confirms one server reading with `Pending` review status and the submitted values.

The flow intentionally omits the optional photo path. The photo path is covered by the existing Jest integration tests; this gate focuses on the failure boundary where a queued reading must survive process death and reconnect safely.

## Controlled backend

Use the sibling backend checkout, SQLite development settings, and an Android emulator. The setup script runs the normal deterministic seed and then creates or resets only the dedicated E2E fixture:

```powershell
./scripts/prepare-mobile-e2e.ps1
```

The fixture is isolated to these values:

| Item | Value |
| --- | --- |
| Username | `mobile_e2e` |
| Password | `mobile-e2e-2026!` |
| Account | `E2E-MOBILE-0001` |
| Meter | `E2E-METER-0001` |
| Route | `Mobile E2E Route` / `E2E-ANDROID` |
| Billing period | `2026-11` |

Start the API from the backend checkout so the Android emulator can reach the host:

```powershell
python manage.py runserver 0.0.0.0:8000
```

Use `EXPO_PUBLIC_API_URL=http://10.0.2.2:8000/api/v1` for the Android emulator. For a physical device, replace `10.0.2.2` with the host's LAN address. Do not use these fixture credentials outside local development.

## Run

Install Maestro and have an Android emulator running with the built app installed. The app identifier is supplied by the Android build configuration:

```powershell
$env:APP_ID = "com.corteswaterworks.mobile"
npm run release-gate
```

To run only the device flow:

```powershell
maestro test -e APP_ID=com.corteswaterworks.mobile .maestro/critical-offline-flow.yaml
```

The release gate runs type checking, lint, the Jest suite, the Reusables doctor check, and this Android flow in that order. A green Jest run alone does not satisfy issue 12; the final command must reach the Maestro step against the controlled backend.
