"""Protecciones de ocupación física y conservación de llegadas anteriores."""
from datetime import timedelta
from django.db import migrations
from django.utils import timezone


RESERVATION_PROJECTION = r"""
CREATE OR REPLACE FUNCTION alfonso_check_projection() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    reservation_id uuid;
    r reservations_reservation%ROWTYPE;
    b reservations_resourceblock%ROWTYPE;
    row_count integer;
    first_position integer;
    last_position integer;
    last_revision bigint;
BEGIN
    IF TG_TABLE_NAME = 'reservations_reservation' THEN
        reservation_id := NEW.id;
    ELSIF TG_TABLE_NAME = 'reservations_tableallocation' THEN
        IF TG_OP = 'DELETE' THEN
            SELECT x.reservation_id INTO reservation_id FROM reservations_resourceblock x WHERE x.id = OLD.block_id;
        ELSE
            SELECT x.reservation_id INTO reservation_id FROM reservations_resourceblock x WHERE x.id = NEW.block_id;
        END IF;
    ELSE
        IF TG_OP = 'DELETE' THEN reservation_id := OLD.reservation_id;
        ELSE reservation_id := NEW.reservation_id; END IF;
    END IF;
    SELECT * INTO r FROM reservations_reservation WHERE id = reservation_id;
    IF NOT FOUND THEN RETURN NULL; END IF;
    SELECT * INTO b FROM reservations_resourceblock x WHERE x.reservation_id = r.id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Each reservation needs one resource block' USING ERRCODE = '23514';
    END IF;
    IF b.restaurant_id <> r.restaurant_id OR b.chair_count <> r.guest_count OR b.starts_at <> r.starts_at
       OR b.ends_at > r.ends_at OR r.ends_at - r.starts_at <> r.duration_minutes * interval '1 minute'
       OR (r.status = 'confirmed' AND (NOT b.blocks_availability OR b.ends_at <> r.ends_at))
       OR (r.status = 'arrived' AND (b.blocks_availability OR NOT EXISTS (SELECT 1 FROM reservations_occupancy o WHERE o.reservation_id = r.id AND o.ended_at IS NULL)))
       OR EXISTS (SELECT 1 FROM reservations_occupancy o WHERE o.reservation_id = r.id
                  AND r.status <> CASE WHEN o.ended_at IS NULL THEN 'arrived' ELSE 'completed' END)
       OR (r.status IN ('cancelled', 'no_show') AND b.blocks_availability)
       OR (r.status = 'completed' AND b.blocks_availability AND b.ends_at > r.updated_at)
       OR NOT EXISTS (SELECT 1 FROM tables_restaurantconfigurationversion c
                      WHERE c.id = r.configuration_id AND c.restaurant_id = r.restaurant_id AND c.activated_at IS NOT NULL)
    THEN
        RAISE EXCEPTION 'Inconsistent reservation resource block' USING ERRCODE = '23514';
    END IF;
    SELECT count(*), min(position), max(position) INTO row_count, first_position, last_position
    FROM reservations_tableallocation WHERE block_id = b.id;
    IF row_count = 0 OR first_position <> 0 OR last_position <> row_count - 1 OR EXISTS (
        SELECT 1 FROM reservations_tableallocation a
        JOIN tables_restauranttable t ON t.id = a.table_id
        WHERE a.block_id = b.id AND (
            a.is_physical OR a.starts_at <> b.starts_at OR a.ends_at <> b.ends_at OR a.blocks_availability <> b.blocks_availability
            OR t.restaurant_id <> r.restaurant_id OR NOT EXISTS (
                SELECT 1 FROM tables_configurationtable c WHERE c.configuration_id = r.configuration_id AND c.table_id = t.id
            )
        )
    ) THEN
        RAISE EXCEPTION 'Inconsistent ordered table allocations' USING ERRCODE = '23514';
    END IF;
    SELECT max(revision) INTO last_revision FROM reservations_reservationevent x WHERE x.reservation_id = r.id;
    IF last_revision IS DISTINCT FROM r.revision THEN
        RAISE EXCEPTION 'Each reservation revision needs its event' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END $$;
"""

PHYSICAL_PROJECTION = r"""
CREATE OR REPLACE FUNCTION alfonso_protect_block_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF ROW(NEW.reservation_id, NEW.occupancy_id, NEW.restaurant_id)
       IS DISTINCT FROM ROW(OLD.reservation_id, OLD.occupancy_id, OLD.restaurant_id) THEN
        RAISE EXCEPTION 'Resource block ownership is immutable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $$;
CREATE FUNCTION alfonso_protect_occupancy() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' OR OLD.ended_at IS NOT NULL THEN
        RAISE EXCEPTION 'Physical occupancy history is immutable' USING ERRCODE = '23514';
    END IF;
    IF ROW(NEW.restaurant_id, NEW.reservation_id, NEW.started_at, NEW.created_at, NEW.created_by_id)
       IS DISTINCT FROM ROW(OLD.restaurant_id, OLD.reservation_id, OLD.started_at, OLD.created_at, OLD.created_by_id)
       OR NEW.revision <> OLD.revision + 1 THEN
        RAISE EXCEPTION 'Occupancy identity requires its next revision' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER protect_occupancy BEFORE UPDATE OR DELETE ON reservations_occupancy
FOR EACH ROW EXECUTE FUNCTION alfonso_protect_occupancy();
CREATE TRIGGER protect_occupancy_event BEFORE UPDATE OR DELETE ON reservations_occupancyevent
FOR EACH ROW EXECUTE FUNCTION alfonso_append_only();
CREATE FUNCTION alfonso_check_occupancy() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    target uuid;
    o reservations_occupancy%ROWTYPE;
    b reservations_resourceblock%ROWTYPE;
    row_count integer;
    first_position integer;
    last_position integer;
BEGIN
    IF TG_TABLE_NAME = 'reservations_occupancy' THEN target := NEW.id;
    ELSIF TG_TABLE_NAME = 'reservations_tableallocation' THEN
        SELECT occupancy_id INTO target FROM reservations_resourceblock
        WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.block_id ELSE NEW.block_id END;
    ELSE
        IF TG_OP = 'DELETE' THEN target := OLD.occupancy_id; ELSE target := NEW.occupancy_id; END IF;
    END IF;
    IF target IS NULL THEN RETURN NULL; END IF;
    SELECT * INTO o FROM reservations_occupancy WHERE id = target;
    IF NOT FOUND THEN RAISE EXCEPTION 'Occupancy cannot be orphaned' USING ERRCODE = '23514'; END IF;
    SELECT * INTO b FROM reservations_resourceblock WHERE occupancy_id = o.id;
    IF NOT FOUND OR b.restaurant_id <> o.restaurant_id OR b.starts_at <> o.started_at
       OR b.chair_count <> o.guest_count OR b.blocks_availability <> (o.ended_at IS NULL)
       OR (o.ended_at IS NULL AND b.ends_at <> o.estimated_end_at)
       OR (o.ended_at IS NOT NULL AND b.ends_at <> greatest(o.started_at + interval '1 microsecond', o.ended_at))
       OR NOT EXISTS (SELECT 1 FROM tables_restaurantconfigurationversion c WHERE c.id = o.configuration_id AND c.restaurant_id = o.restaurant_id AND c.activated_at IS NOT NULL)
    THEN RAISE EXCEPTION 'Inconsistent physical block' USING ERRCODE = '23514'; END IF;
    SELECT count(*), min(position), max(position) INTO row_count, first_position, last_position
    FROM reservations_tableallocation WHERE block_id = b.id;
    IF row_count = 0 OR first_position <> 0 OR last_position <> row_count - 1 OR EXISTS (
        SELECT 1 FROM reservations_tableallocation a
        JOIN tables_restauranttable t ON t.id = a.table_id
        WHERE a.block_id = b.id AND (NOT a.is_physical OR a.starts_at <> b.starts_at OR a.ends_at <> b.ends_at
            OR a.blocks_availability <> b.blocks_availability OR t.restaurant_id <> o.restaurant_id
            OR NOT EXISTS (SELECT 1 FROM tables_configurationtable c WHERE c.configuration_id = o.configuration_id AND c.table_id = t.id AND c.zone = o.zone))
    ) THEN RAISE EXCEPTION 'Inconsistent physical allocations' USING ERRCODE = '23514'; END IF;
    IF o.reservation_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM reservations_reservation r JOIN reservations_resourceblock p ON p.reservation_id = r.id
        WHERE r.id = o.reservation_id AND r.restaurant_id = o.restaurant_id AND NOT p.blocks_availability
          AND r.status = CASE WHEN o.ended_at IS NULL THEN 'arrived' ELSE 'completed' END
    ) THEN RAISE EXCEPTION 'Reservation and occupancy must share their lifecycle' USING ERRCODE = '23514'; END IF;
    IF (SELECT max(revision) FROM reservations_occupancyevent WHERE occupancy_id = o.id) IS DISTINCT FROM o.revision THEN
        RAISE EXCEPTION 'Each occupancy revision needs its event' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER occupancy_projection AFTER INSERT OR UPDATE ON reservations_occupancy
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION alfonso_check_occupancy();
CREATE CONSTRAINT TRIGGER physical_block_projection AFTER INSERT OR UPDATE OR DELETE ON reservations_resourceblock
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION alfonso_check_occupancy();
CREATE CONSTRAINT TRIGGER physical_allocation_projection AFTER INSERT OR UPDATE OR DELETE ON reservations_tableallocation
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION alfonso_check_occupancy();
CREATE CONSTRAINT TRIGGER physical_event_projection AFTER INSERT ON reservations_occupancyevent
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION alfonso_check_occupancy();
"""


def preserve_arrivals(apps, schema_editor):
    Reservation = apps.get_model("reservations", "Reservation")
    Occupancy = apps.get_model("reservations", "Occupancy")
    Event = apps.get_model("reservations", "OccupancyEvent")
    Block = apps.get_model("reservations", "ResourceBlock")
    Allocation = apps.get_model("reservations", "TableAllocation")
    reference = timezone.now()
    for booking in Reservation.objects.filter(status="arrived").select_related("resource_block"):
        arrival = booking.events.filter(event_type="arrived").order_by("revision").first()
        started = arrival.occurred_at if arrival else booking.updated_at
        original = booking.resource_block
        rows = list(original.allocations.select_related("table").order_by("position"))
        occupancy = Occupancy.objects.create(restaurant_id=booking.restaurant_id, configuration_id=booking.configuration_id,
            reservation=booking, guest_count=booking.guest_count, zone=booking.assigned_zone,
            head_seats_used=booking.head_seats_used, is_exceptional=booking.is_exceptional,
            started_at=started, estimated_end_at=max(booking.ends_at, started + timedelta(minutes=1)),
            created_at=started, updated_at=started, created_by_id=arrival.actor_id if arrival else booking.created_by_id)
        original.blocks_availability = False
        original.save(update_fields=["blocks_availability"])
        original.allocations.update(blocks_availability=False)
        block = Block.objects.create(occupancy=occupancy, restaurant_id=booking.restaurant_id, starts_at=started,
            ends_at=occupancy.estimated_end_at, chair_count=booking.guest_count)
        Allocation.objects.bulk_create([Allocation(block=block, table_id=row.table_id, position=i, starts_at=started,
            ends_at=block.ends_at, is_physical=True) for i, row in enumerate(rows)])
        snapshot = {"id": str(occupancy.pk), "revision": 1, "configuration_id": occupancy.configuration_id,
            "reservation_id": str(booking.pk), "guest_count": occupancy.guest_count, "zone": occupancy.zone,
            "table_ids": [row.table.engine_id for row in rows], "started_at": started.isoformat(),
            "estimated_end_at": occupancy.estimated_end_at.isoformat(), "ended_at": None,
            "overdue": occupancy.estimated_end_at <= reference, "created_by_id": occupancy.created_by_id,
            "updated_at": started.isoformat()}
        Event.objects.create(occupancy=occupancy, event_type="migrated_arrival", actor_id=occupancy.created_by_id,
            occurred_at=reference, revision=1, after=snapshot)


class Migration(migrations.Migration):
    dependencies = [("reservations", "0006_physical_occupancy")]
    operations = [migrations.RunSQL(RESERVATION_PROJECTION + PHYSICAL_PROJECTION), migrations.RunPython(preserve_arrivals)]
