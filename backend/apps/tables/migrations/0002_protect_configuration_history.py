"""Protege versiones activadas e identidades incluso ante escrituras masivas."""

from django.db import migrations


FORWARD = """
CREATE FUNCTION alfonso_protect_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.activated_at IS NOT NULL THEN
        RAISE EXCEPTION 'Activated configurations are immutable' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER protect_configuration_version BEFORE UPDATE OR DELETE
ON tables_restaurantconfigurationversion FOR EACH ROW EXECUTE FUNCTION alfonso_protect_version();

CREATE FUNCTION alfonso_protect_inventory() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP <> 'INSERT' AND EXISTS (
        SELECT 1 FROM tables_restaurantconfigurationversion
        WHERE id = OLD.configuration_id AND activated_at IS NOT NULL
    ) THEN
        RAISE EXCEPTION 'Activated inventories are immutable' USING ERRCODE = '23514';
    END IF;
    IF TG_OP <> 'DELETE' THEN
        IF EXISTS (SELECT 1 FROM tables_restaurantconfigurationversion
                   WHERE id = NEW.configuration_id AND activated_at IS NOT NULL) THEN
            RAISE EXCEPTION 'Activated inventories are immutable' USING ERRCODE = '23514';
        END IF;
        IF NOT EXISTS (
            SELECT 1 FROM tables_restaurantconfigurationversion c
            JOIN tables_restauranttable t ON t.id = NEW.table_id
            WHERE c.id = NEW.configuration_id AND c.restaurant_id = t.restaurant_id
        ) THEN
            RAISE EXCEPTION 'Inventory belongs to another restaurant' USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;
    RETURN OLD;
END $$;
CREATE TRIGGER protect_configuration_inventory BEFORE INSERT OR UPDATE OR DELETE
ON tables_configurationtable FOR EACH ROW EXECUTE FUNCTION alfonso_protect_inventory();

CREATE FUNCTION alfonso_protect_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Physical table identities cannot be changed or recycled' USING ERRCODE = '23514';
END $$;
CREATE TRIGGER protect_table_identity BEFORE UPDATE OR DELETE
ON tables_restauranttable FOR EACH ROW EXECUTE FUNCTION alfonso_protect_identity();

CREATE FUNCTION alfonso_check_active_configuration() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.active_configuration_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM tables_restaurantconfigurationversion
        WHERE id = NEW.active_configuration_id AND restaurant_id = NEW.id AND activated_at IS NOT NULL
    ) THEN
        RAISE EXCEPTION 'Active configuration must be activated and belong to this restaurant' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER check_active_configuration BEFORE INSERT OR UPDATE
ON tables_restaurant FOR EACH ROW EXECUTE FUNCTION alfonso_check_active_configuration();
"""

REVERSE = """
DROP TRIGGER check_active_configuration ON tables_restaurant;
DROP FUNCTION alfonso_check_active_configuration();
DROP TRIGGER protect_table_identity ON tables_restauranttable;
DROP FUNCTION alfonso_protect_identity();
DROP TRIGGER protect_configuration_inventory ON tables_configurationtable;
DROP FUNCTION alfonso_protect_inventory();
DROP TRIGGER protect_configuration_version ON tables_restaurantconfigurationversion;
DROP FUNCTION alfonso_protect_version();
"""


class Migration(migrations.Migration):
    dependencies = [("tables", "0001_initial")]
    operations = [migrations.RunSQL(FORWARD, REVERSE)]
