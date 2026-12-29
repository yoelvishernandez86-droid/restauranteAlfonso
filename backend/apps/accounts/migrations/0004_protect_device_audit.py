from django.db import migrations

FORWARD = """
CREATE TRIGGER protect_device_access_event BEFORE UPDATE OR DELETE
ON accounts_deviceaccessevent FOR EACH ROW EXECUTE FUNCTION alfonso_append_only();
CREATE FUNCTION alfonso_protect_device_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
        RAISE EXCEPTION 'Institutional identity must remain stable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER protect_device_identity BEFORE UPDATE OR DELETE ON accounts_institutionaldevice
FOR EACH ROW EXECUTE FUNCTION alfonso_protect_device_identity();
"""
REVERSE = """
DROP TRIGGER protect_device_identity ON accounts_institutionaldevice;
DROP FUNCTION alfonso_protect_device_identity();
DROP TRIGGER protect_device_access_event ON accounts_deviceaccessevent;
"""


class Migration(migrations.Migration):
    dependencies = [("accounts", "0003_deviceaccessevent_institutionaldevice_and_more")]
    operations = [migrations.RunSQL(FORWARD, REVERSE)]
