"""Historial inmutable y coherencia al commit de la proyección de recursos."""

from django.db import migrations


FORWARD = """
CREATE FUNCTION alfonso_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Reservation history is append only' USING ERRCODE = '23514';
END $$;
CREATE TRIGGER protect_reservation_event BEFORE UPDATE OR DELETE
ON reservations_reservationevent FOR EACH ROW EXECUTE FUNCTION alfonso_append_only();
CREATE TRIGGER protect_idempotency_record BEFORE UPDATE OR DELETE
ON reservations_idempotencyrecord FOR EACH ROW EXECUTE FUNCTION alfonso_append_only();

CREATE FUNCTION alfonso_protect_reservation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Reservations must retain their history' USING ERRCODE = '23514';
    END IF;
    IF ROW(NEW.original_name, NEW.original_phone, NEW.created_at, NEW.created_by_id,
           NEW.customer_user_id, NEW.origin, NEW.restaurant_id)
       IS DISTINCT FROM ROW(OLD.original_name, OLD.original_phone, OLD.created_at,
           OLD.created_by_id, OLD.customer_user_id, OLD.origin, OLD.restaurant_id) THEN
        RAISE EXCEPTION 'Original contact and identity are immutable' USING ERRCODE = '23514';
    END IF;
    IF NEW.revision <> OLD.revision + 1 THEN
        RAISE EXCEPTION 'Reservation changes require the next revision' USING ERRCODE = '23514';
    END IF;
    IF NEW.status <> OLD.status AND NOT (
        (OLD.status = 'confirmed' AND NEW.status IN ('arrived', 'cancelled', 'no_show')) OR
        (OLD.status = 'arrived' AND NEW.status = 'completed') OR
        (OLD.status IN ('cancelled', 'no_show') AND NEW.status = 'confirmed')
    ) THEN
        RAISE EXCEPTION 'Invalid reservation transition' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER protect_reservation BEFORE UPDATE OR DELETE
ON reservations_reservation FOR EACH ROW EXECUTE FUNCTION alfonso_protect_reservation();

CREATE FUNCTION alfonso_protect_block_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF ROW(NEW.reservation_id, NEW.restaurant_id) IS DISTINCT FROM ROW(OLD.reservation_id, OLD.restaurant_id) THEN
        RAISE EXCEPTION 'Resource block ownership is immutable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER protect_block_owner BEFORE UPDATE ON reservations_resourceblock
FOR EACH ROW EXECUTE FUNCTION alfonso_protect_block_owner();

CREATE FUNCTION alfonso_protect_allocation_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.block_id <> OLD.block_id THEN
        RAISE EXCEPTION 'Allocation ownership is immutable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER protect_allocation_owner BEFORE UPDATE ON reservations_tableallocation
FOR EACH ROW EXECUTE FUNCTION alfonso_protect_allocation_owner();

CREATE FUNCTION alfonso_check_projection() RETURNS trigger LANGUAGE plpgsql AS $$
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
       OR (r.status IN ('confirmed', 'arrived') AND (NOT b.blocks_availability OR b.ends_at <> r.ends_at))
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
            a.starts_at <> b.starts_at OR a.ends_at <> b.ends_at OR a.blocks_availability <> b.blocks_availability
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
CREATE CONSTRAINT TRIGGER reservation_projection AFTER INSERT OR UPDATE ON reservations_reservation
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION alfonso_check_projection();
CREATE CONSTRAINT TRIGGER block_projection AFTER INSERT OR UPDATE OR DELETE ON reservations_resourceblock
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION alfonso_check_projection();
CREATE CONSTRAINT TRIGGER allocation_projection AFTER INSERT OR UPDATE OR DELETE ON reservations_tableallocation
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION alfonso_check_projection();
CREATE CONSTRAINT TRIGGER event_projection AFTER INSERT ON reservations_reservationevent
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION alfonso_check_projection();
"""

REVERSE = """
DROP TRIGGER event_projection ON reservations_reservationevent;
DROP TRIGGER allocation_projection ON reservations_tableallocation;
DROP TRIGGER block_projection ON reservations_resourceblock;
DROP TRIGGER reservation_projection ON reservations_reservation;
DROP FUNCTION alfonso_check_projection();
DROP TRIGGER protect_allocation_owner ON reservations_tableallocation;
DROP FUNCTION alfonso_protect_allocation_owner();
DROP TRIGGER protect_block_owner ON reservations_resourceblock;
DROP FUNCTION alfonso_protect_block_owner();
DROP TRIGGER protect_reservation ON reservations_reservation;
DROP FUNCTION alfonso_protect_reservation();
DROP TRIGGER protect_idempotency_record ON reservations_idempotencyrecord;
DROP TRIGGER protect_reservation_event ON reservations_reservationevent;
DROP FUNCTION alfonso_append_only();
"""


class Migration(migrations.Migration):
    dependencies = [("reservations", "0001_initial"), ("tables", "0002_protect_configuration_history")]
    operations = [migrations.RunSQL(FORWARD, REVERSE)]
