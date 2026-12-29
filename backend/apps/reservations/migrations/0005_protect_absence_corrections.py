from django.db import migrations

FORWARD = """
CREATE TRIGGER protect_no_show_correction BEFORE UPDATE OR DELETE
ON reservations_noshowcorrection FOR EACH ROW EXECUTE FUNCTION alfonso_append_only();
CREATE FUNCTION alfonso_check_absence_correction() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM reservations_reservationevent a JOIN reservations_reservationevent c
        ON a.reservation_id = c.reservation_id WHERE a.id = NEW.absence_event_id
        AND c.id = NEW.correction_event_id AND a.event_type = 'no_show'
        AND c.event_type IN ('no_show_corrected', 'reactivated') AND c.revision > a.revision
        AND length(trim(c.reason)) > 0 AND c.actor_id IS NOT NULL
    ) THEN
        RAISE EXCEPTION 'Invalid absence correction' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER check_absence_correction BEFORE INSERT ON reservations_noshowcorrection
FOR EACH ROW EXECUTE FUNCTION alfonso_check_absence_correction();
"""
REVERSE = """
DROP TRIGGER check_absence_correction ON reservations_noshowcorrection;
DROP FUNCTION alfonso_check_absence_correction();
DROP TRIGGER protect_no_show_correction ON reservations_noshowcorrection;
"""


class Migration(migrations.Migration):
    dependencies = [("reservations", "0004_alter_reservation_options_noshowcorrection")]
    operations = [migrations.RunSQL(FORWARD, REVERSE)]
