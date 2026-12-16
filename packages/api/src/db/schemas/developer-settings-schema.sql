CREATE TABLE developer_settings
(
  -- Durations
  is_instant_building_construction_enabled INTEGER NOT NULL CHECK (is_instant_building_construction_enabled IN (0, 1)),
  is_instant_unit_training_enabled INTEGER NOT NULL CHECK (is_instant_unit_training_enabled IN (0, 1)),
  is_instant_unit_improvement_enabled INTEGER NOT NULL CHECK (is_instant_unit_improvement_enabled IN (0, 1)),
  is_instant_unit_research_enabled INTEGER NOT NULL CHECK (is_instant_unit_research_enabled IN (0, 1)),
  is_instant_unit_travel_enabled INTEGER NOT NULL CHECK (is_instant_unit_travel_enabled IN (0, 1)),

  is_free_celebrations_enabled INTEGER NOT NULL DEFAULT 0 CHECK (is_free_celebrations_enabled IN (0, 1)),
  is_instant_celebrations_enabled INTEGER NOT NULL DEFAULT 0 CHECK (is_instant_celebrations_enabled IN (0, 1)),

  -- Cost
  is_free_building_construction_enabled INTEGER NOT NULL CHECK (is_free_building_construction_enabled IN (0, 1)),
  is_free_unit_training_enabled INTEGER NOT NULL CHECK (is_free_unit_training_enabled IN (0, 1)),
  is_free_unit_improvement_enabled INTEGER NOT NULL CHECK (is_free_unit_improvement_enabled IN (0, 1)),
  is_free_unit_research_enabled INTEGER NOT NULL CHECK (is_free_unit_research_enabled IN (0, 1)),
  is_free_hunting_parties_enabled INTEGER NOT NULL CHECK (is_free_hunting_parties_enabled IN (0, 1)),
  is_instant_hero_revive_enabled INTEGER NOT NULL CHECK (is_instant_hero_revive_enabled IN (0, 1)),
  is_free_hero_revive_enabled INTEGER NOT NULL CHECK (is_free_hero_revive_enabled IN (0, 1)),

  -- Local testing (fork): unlimited building queue whose entries wait for resources
  is_waiting_building_queue_enabled INTEGER NOT NULL DEFAULT 0 CHECK (is_waiting_building_queue_enabled IN (0, 1)),
  -- Local testing (fork): Romans get a single building slot like other tribes
  is_single_building_queue_enabled INTEGER NOT NULL DEFAULT 0 CHECK (is_single_building_queue_enabled IN (0, 1)),
  -- Local testing (fork): the hero produces no resources
  is_hero_production_disabled INTEGER NOT NULL DEFAULT 0 CHECK (is_hero_production_disabled IN (0, 1)),
  -- Local testing (fork): starting CP and village 2 CP follow the Travian table for the server speed
  is_travian_village_culture_points_enabled INTEGER NOT NULL DEFAULT 0 CHECK (is_travian_village_culture_points_enabled IN (0, 1))
) STRICT;
