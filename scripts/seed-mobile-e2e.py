"""Create the deterministic backend fixture used by the Android Maestro flow."""

from __future__ import annotations

import argparse
import os
import sys
from datetime import date
from pathlib import Path


ACCOUNT_NUMBER = "E2E-MOBILE-0001"
METER_SERIAL = "E2E-METER-0001"
ROUTE_NAME = "Mobile E2E Route"
ROUTE_CODE = "E2E-ANDROID"
BILLING_PERIOD = "2026-11"
USERNAME = "mobile_e2e"
PASSWORD = "mobile-e2e-2026!"


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--backend", required=True, type=Path)
    args = parser.parse_args()

    backend = args.backend.resolve()
    sys.path.insert(0, str(backend))
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings.development")

    import django

    django.setup()

    from django.contrib.auth.models import Group, User
    from apps.billing.models import (
        AccountClassification,
        Customer,
        Meter,
        MeterReading,
        Route,
        RouteAssignment,
        RouteStop,
        WaterAccount,
    )

    plumber_group, _ = Group.objects.get_or_create(name="Plumber")
    user, _ = User.objects.get_or_create(username=USERNAME)
    user.is_active = True
    user.is_staff = False
    user.set_password(PASSWORD)
    user.save(update_fields=["is_active", "is_staff", "password"])
    user.groups.add(plumber_group)

    classification, _ = AccountClassification.objects.get_or_create(
        name="Residential",
        defaults={"is_active": True, "description": "Controlled Android E2E fixture"},
    )
    account = WaterAccount.objects.filter(account_number=ACCOUNT_NUMBER).first()
    if account is None:
        customer = Customer.objects.create(
            first_name="Android",
            last_name="E2E Reader",
            email="mobile-e2e@example.test",
        )
        account = WaterAccount.objects.create(
            account_number=ACCOUNT_NUMBER,
            customer=customer,
            classification=classification,
            address="1 E2E Test Street",
            barangay="Poblacion",
            status=WaterAccount.Status.ACTIVE,
        )
    else:
        account.status = WaterAccount.Status.ACTIVE
        account.classification = classification
        account.save(update_fields=["status", "classification"])

    meter, _ = Meter.objects.get_or_create(
        serial_number=METER_SERIAL,
        defaults={
            "account": account,
            "size": "1/2 inch",
            "installation_date": date(2025, 1, 1),
            "initial_reading": "100.000",
            "is_active": True,
        },
    )
    if meter.account_id != account.pk:
        raise RuntimeError(f"{METER_SERIAL} belongs to another account")

    route, _ = Route.objects.update_or_create(
        name=ROUTE_NAME,
        defaults={
            "code": ROUTE_CODE,
            "description": "Controlled Android E2E route",
            "is_active": True,
        },
    )
    RouteStop.objects.update_or_create(
        route=route,
        sequence=1,
        defaults={"account": account, "meter": meter, "is_active": True},
    )
    RouteAssignment.objects.update_or_create(
        route=route,
        billing_period=BILLING_PERIOD,
        defaults={"reader": user, "status": RouteAssignment.Status.ACTIVE},
    )

    # A rerun starts the same controlled scenario instead of colliding with
    # the prior reading for this account and billing period.
    MeterReading.objects.filter(account=account, billing_period=BILLING_PERIOD).delete()

    print(f"fixture ready: {USERNAME} / {PASSWORD}")
    print(f"account={ACCOUNT_NUMBER} meter={METER_SERIAL} period={BILLING_PERIOD}")


if __name__ == "__main__":
    main()
