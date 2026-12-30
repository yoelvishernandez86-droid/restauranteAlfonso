export type ReservationSettings = {
  time_zone: string; opening_time: string; first_reservation_time: string; closing_time: string; latest_start_time: string;
  slot_minutes: number; duration_minutes: number; minimum_advance_minutes: number;
  max_reservations_per_slot: number; max_guests: number; total_chairs: number; allow_indoor_head_seats_as_last_resort: boolean;
};
export type ConfigurationTable = { id: number; number: number; zone: "terraza" | "interior"; normal_chair_count: number; x: number; y: number };
export type AssignmentSettings = {
  terrace_three_table_alternatives: number[]; terrace_three_person_priority: number[]; terrace_small_table_priority: number[];
  terrace_preferred_sequences: number[][]; terrace_origin_two_sequences: number[][];
  interior_table_order: number[]; interior_reverse_order_origins: number[]; terrace_pair_tables: number[][];
  terrace_eight_person_preferences: Record<string, number[]>;
  seats_per_table: number; single_table_capacity: number; single_table_head_seats: number; group_head_seats: number;
};
export type ManagerConfiguration = { reservation: ReservationSettings; tables: ConfigurationTable[]; assignment: AssignmentSettings };
export type ConfigurationChange = { path: string; before: unknown; after: unknown };
export type ConfigurationAuthor = { id: number; name: string } | null;
export type ConfigurationVersion = {
  id: number; version: number; base_configuration_id: number | null; status: "active" | "draft" | "superseded";
  created_at: string; created_by: ConfigurationAuthor; activated_at: string | null; activated_by: ConfigurationAuthor;
  activation_reason: string; configuration: ManagerConfiguration; changes: ConfigurationChange[];
};
export type ConfigurationState = { active: ConfigurationVersion; table_identities: { engine_id: number; number: number }[] };
export type ConfigurationHistory = { versions: ConfigurationVersion[]; page: number; has_more: boolean };
export type ConfigurationConflict = { rule: string; reservation?: string; date?: string; minute?: number; at_microseconds?: number };
export type ConfigurationValidation = { version_id: number; active_version_id: number; compatible: boolean; conflicts: ConfigurationConflict[]; checked_at: string };
