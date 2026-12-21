'use strict';

/**
 * Star Citizen game telemetry schema `sc.game.telemetry.v1` (Alpha 5.0.0),
 * as field tables for the zero-dependency decoder in `scTelemetryProto.js`.
 *
 * Message, field and enum names and numbers follow CIG's Star Citizen SDK
 * (`cig-oss/starcitizen-sdk`, `crates/sc-telemetry-proto/proto/sc/game/
 * telemetry/v1/{api,types}.proto`; api.proto Perforce change 13359035,
 * types.proto 13267051). That schema is © Cloud Imperium Games, used and
 * adapted under the Star Citizen Developer Terms and Licence (free,
 * non-commercial Star Citizen projects only) — see
 * `docs/STAR-CITIZEN-TELEMETRY.md`. This file is an adaptation: field
 * tables instead of .proto text, enum names shortened to their suffix in
 * lower case (`QUANTUM_TRAVEL_STATE_TRAVELING` → `traveling`). It is not
 * covered by this repository's MIT licence.
 *
 * Unofficial, independent project: not endorsed or supported by Roberts
 * Space Industries or Cloud Imperium Games.
 *
 * Field tuple: `[name, type, flags]`; flags `r` = repeated, `o` = proto3
 * `optional` (or a message field: unset stays `undefined`). Scalar types:
 * bool, float, double, int32, int64, uint32, uint64, string. Other types
 * name an enum (`ENUMS`) or a message (`MESSAGES`).
 */

const PACKAGE = 'sc.game.telemetry.v1';
const SERVICE = `${PACKAGE}.GameTelemetryService`;
const SCHEMA_VERSION = 'v1';
const GAME_VERSION = 'Alpha 5.0.0';

const ENUMS = {
  VehicleComponentDeploymentState: ['unspecified', 'retracted', 'deploying', 'deployed', 'retracting'],
  DoorOpenState: ['unspecified', 'opened', 'closed'],
  DoorLockState: ['unspecified', 'unlocked', 'locked'],
  VehicleType: ['unspecified', 'spaceship', 'ground', 'gravlev', 'boat'],
  VehicleMasterMode: ['unspecified', 'navigation', 'scm', 'stealth'],
  AnnunciatorState: ['unspecified', 'nominal', 'off', 'minor_flashing', 'minor_on', 'major_flashing', 'major_on'],
  CountermeasureType: ['unspecified', 'decoy', 'noise'],
  GameEventType: ['unspecified', 'actor_spawn', 'actor_dead', 'actor_enter_seat', 'actor_leave_seat', 'actor_respawn', 'actor_downed'],
  ActorLocomotionState: ['unspecified', 'on_foot', 'eva', 'seated'],
  ActorCrewRole: ['unspecified', 'pilot', 'gunner', 'crew'],
  // 10 is reserved in the schema.
  ActorOperatorMode: ['unspecified', 'inactive', 'flight', 'combat', 'turret', 'missile', 'scanning', 'mining', 'quantum_navigation', 'refuel', null, 'salvage'],
  QuantumTravelState: ['unspecified', 'off', 'idle', 'aligning', 'traveling', 'cooldown'],
  GameState: ['unspecified', 'front_end', 'loading', 'in_game'],
  TriggerGameActionStatus: ['unspecified', 'ok', 'unknown_action', 'map_inactive', 'rate_limited', 'failed', 'hold_not_allowed', 'filtered']
};

const MESSAGES = {
  // api.proto
  TelemetryStreamResponse: {
    1: ['header', 'FrameHeader'],
    3: ['vehicle', 'VehicleFrame'],
    4: ['weapons', 'WeaponsFrame'],
    5: ['events', 'EventsFrame'],
    6: ['actor', 'ActorFrame'],
    7: ['force_feedback', 'ForceFeedbackFrame'],
    8: ['turret', 'TurretFrame'],
    9: ['game', 'GameFrame']
  },
  TriggerableAction: {
    1: ['action_name', 'string'],
    2: ['category', 'string'],
    3: ['holdable', 'bool']
  },
  ListTriggerableActionsResponse: {
    1: ['actions', 'TriggerableAction', 'r']
  },

  // types.proto
  Availability: { 1: ['enabled', 'bool'], 2: ['active', 'bool'] },
  Gauge: { 1: ['current', 'float'], 2: ['max', 'float'] },
  VehicleDoorState: { 1: ['open_state', 'DoorOpenState'], 2: ['lock_state', 'DoorLockState'] },
  VehicleFlightSettings: {
    1: ['ifcs_coupled', 'Availability'],
    2: ['ifcs_esp', 'Availability'],
    3: ['ifcs_gravity_compensation', 'Availability'],
    4: ['ifcs_g_safe', 'Availability'],
    5: ['ifcs_cruise_mode', 'Availability'],
    6: ['ifcs_spacebreak_enables_boost', 'bool'],
    7: ['ifcs_speed_limiter', 'Availability'],
    8: ['ifcs_proximity_assist', 'Availability'],
    9: ['ifcs_proximity_assist_landing', 'Availability'],
    10: ['ifcs_stability', 'Availability'],
    11: ['ifcs_core', 'Availability'],
    12: ['advanced_hud_enabled_scm', 'bool'],
    13: ['advanced_hud_enabled_nav', 'bool'],
    14: ['advanced_hud_labels', 'bool'],
    15: ['course_prediction', 'bool'],
    16: ['ifcs_wind_compensation', 'Availability'],
    17: ['ifcs_g_safe_disabled_by_boost', 'bool'],
    18: ['ifcs_command_behaviour', 'Availability'],
    19: ['flight_light_amplification', 'bool']
  },
  VehicleFlightState: {
    1: ['is_landed', 'bool'],
    2: ['gear', 'VehicleComponentDeploymentState', 'o'],
    3: ['vtol', 'VehicleComponentDeploymentState', 'o'],
    4: ['transformation', 'VehicleComponentDeploymentState', 'o']
  },
  VehicleFlight: {
    1: ['state', 'VehicleFlightState'],
    2: ['settings', 'VehicleFlightSettings'],
    3: ['instruments', 'VehicleFlightInstruments']
  },
  VehicleFlightInstruments: {
    1: ['speed', 'float'],
    2: ['hydrogen_fuel', 'float'],
    3: ['quantum_fuel', 'float', 'o'],
    4: ['g_meter', 'Gauge'],
    5: ['boost', 'VehicleThrusterBoost'],
    6: ['altitude', 'float', 'o'],
    7: ['radar_altitude', 'float'],
    8: ['vertical_speed_indicator', 'float'],
    9: ['atmospheric_density', 'float'],
    10: ['heading', 'float']
  },
  VehicleThrusterBoost: {
    1: ['engaged', 'bool'],
    2: ['output', 'float'],
    3: ['reserves', 'float'],
    4: ['critical', 'bool']
  },
  VehiclePowerState: {
    1: ['powerplants', 'bool'],
    2: ['engines', 'bool'],
    3: ['weapons', 'bool'],
    4: ['coolers', 'bool'],
    5: ['life_support', 'bool'],
    6: ['gravity_generators', 'bool'],
    7: ['sensors', 'bool'],
    8: ['shield_generators', 'bool'],
    9: ['shield_emitters', 'bool']
  },
  VehicleAnnunciator: {
    1: ['pwr', 'AnnunciatorState'],
    2: ['wpn', 'AnnunciatorState'],
    3: ['thr', 'AnnunciatorState'],
    4: ['shld', 'AnnunciatorState'],
    5: ['cool', 'AnnunciatorState'],
    6: ['qdrv', 'AnnunciatorState'],
    7: ['radr', 'AnnunciatorState'],
    8: ['prox', 'AnnunciatorState'],
    9: ['hit', 'AnnunciatorState'],
    10: ['misl', 'AnnunciatorState']
  },
  VehicleShields: { 1: ['level', 'float'], 2: ['faces', 'float', 'r'] },
  VehicleMasterModeState: { 1: ['mode', 'VehicleMasterMode'], 2: ['spooled', 'bool'] },
  VehicleState: {
    1: ['name', 'string'],
    2: ['class_name', 'string'],
    3: ['manufacturer', 'string'],
    4: ['type', 'VehicleType'],
    5: ['lights_enabled', 'bool'],
    6: ['doors', 'VehicleDoorState'],
    7: ['annunciators', 'VehicleAnnunciator'],
    8: ['flight', 'VehicleFlight'],
    9: ['power', 'VehiclePowerState'],
    10: ['shields', 'VehicleShields'],
    11: ['health', 'float', 'o'],
    12: ['master_mode', 'VehicleMasterModeState'],
    13: ['quantum_travel', 'VehicleQuantumTravel']
  },
  VehicleFrame: { 2: ['state', 'VehicleState'] },
  WeaponsSettings: {
    1: ['fallback_convergence_distance', 'bool'],
    2: ['magnified_ui', 'bool'],
    3: ['precision_lines', 'bool'],
    4: ['staggered_fire', 'bool'],
    5: ['use_lag_pips', 'bool'],
    6: ['use_single_pips', 'bool'],
    7: ['use_fading_pips', 'bool'],
    8: ['gimbals_locked', 'bool']
  },
  WeaponState: {
    1: ['name', 'string'],
    2: ['is_powered', 'bool'],
    3: ['ready_to_fire', 'bool'],
    4: ['contained_in_preset', 'bool']
  },
  Countermeasures: { 1: ['type', 'CountermeasureType'], 2: ['amount', 'uint32'] },
  WeaponsFrame: {
    1: ['settings', 'WeaponsSettings'],
    2: ['preset_index', 'uint32'],
    3: ['preset_name', 'string'],
    4: ['weapons', 'WeaponState', 'r'],
    5: ['countermeasures', 'Countermeasures', 'r']
  },
  GameEvent: { 1: ['type', 'GameEventType'] },
  EventsFrame: { 1: ['events', 'GameEvent', 'r'] },
  AxisFeedback: { 1: ['resistance', 'float'], 2: ['damping', 'float'] },
  FeedbackAxes: { 1: ['x', 'AxisFeedback'], 2: ['y', 'AxisFeedback'], 3: ['z', 'AxisFeedback'] },
  ForceFeedbackFrame: {
    2: ['angular', 'FeedbackAxes'],
    3: ['linear', 'FeedbackAxes'],
    4: ['gunfire', 'float'],
    5: ['stick_shaker', 'float']
  },
  LocationName: { 1: ['id', 'string'], 2: ['display_name', 'string'] },
  ActorLocation: {
    1: ['hierarchy', 'LocationName', 'r'],
    2: ['jurisdiction', 'LocationName'],
    3: ['armistice_zone', 'bool']
  },
  VehicleQuantumTravel: {
    1: ['state', 'QuantumTravelState'],
    2: ['spool_ratio', 'float'],
    3: ['calibration_ratio', 'float'],
    4: ['destination', 'LocationName'],
    5: ['eta_seconds', 'float', 'o'],
    6: ['remaining_distance_m', 'double', 'o']
  },
  ActorVitals: {
    1: ['health', 'Gauge'],
    2: ['oxygen', 'Gauge'],
    3: ['hunger', 'Gauge'],
    4: ['thirst', 'Gauge'],
    5: ['body_temperature', 'Gauge'],
    7: ['heart_rate', 'float'],
    8: ['gravity', 'float'],
    9: ['pressure', 'float'],
    10: ['intoxication_level', 'int32']
  },
  ActorEnvironment: {
    1: ['external_temperature', 'float'],
    2: ['ambient_radiation_rate', 'float'],
    3: ['breathable_atmosphere', 'bool']
  },
  ContractObjective: { 1: ['text', 'string'] },
  ContractDetails: {
    1: ['contract_id', 'string'],
    2: ['title', 'string'],
    3: ['giver_name', 'string'],
    4: ['current_objective', 'ContractObjective'],
    5: ['objectives_completed', 'uint32'],
    6: ['objectives_total', 'uint32'],
    7: ['ends_at_unix_ms', 'int64', 'o']
  },
  ActorContract: { 1: ['revision', 'uint32'], 2: ['details', 'ContractDetails'] },
  ActorState: {
    1: ['locomotion', 'ActorLocomotionState'],
    2: ['crew_role', 'ActorCrewRole'],
    3: ['seat_name', 'string'],
    4: ['uec_balance', 'int64'],
    5: ['operator_mode', 'ActorOperatorMode', 'o'],
    6: ['location', 'ActorLocation'],
    7: ['tracked_contract', 'ActorContract'],
    8: ['crime_stat', 'uint32'],
    9: ['player_name', 'string']
  },
  ActorFrame: {
    1: ['vitals', 'ActorVitals'],
    2: ['state', 'ActorState'],
    3: ['environment', 'ActorEnvironment']
  },
  TurretFrame: { 1: ['light_amplification', 'bool'] },
  FrameHeader: { 1: ['sequence', 'uint64'], 2: ['game_time_unix_ms', 'int64'] },
  VideoMemory: { 1: ['used_mb', 'uint32'], 2: ['budget_mb', 'uint32'] },
  NetworkStats: {
    1: ['ping_ms', 'float'],
    2: ['packet_loss_percent', 'float'],
    3: ['bits_per_second_in', 'uint32'],
    4: ['bits_per_second_out', 'uint32']
  },
  ServerPerformance: {
    1: ['fps', 'float'],
    2: ['min_frame_time_ms', 'float'],
    3: ['max_frame_time_ms', 'float'],
    4: ['hitch_count', 'uint32']
  },
  GameDebugInfo: {
    1: ['fps', 'float'],
    2: ['frame_time_ms', 'float'],
    3: ['main_thread_ms', 'float'],
    4: ['render_thread_ms', 'float'],
    5: ['gpu_ms', 'float', 'o'],
    6: ['vram', 'VideoMemory'],
    7: ['network', 'NetworkStats'],
    8: ['server', 'ServerPerformance'],
    9: ['universe_time_unix_ms', 'int64'],
    10: ['shard_id', 'string', 'o'],
    11: ['shard_name', 'string', 'o']
  },
  GameFrame: {
    1: ['state', 'GameState'],
    2: ['menu_open', 'bool'],
    3: ['game_mode', 'string'],
    5: ['debug', 'GameDebugInfo']
  }
};

module.exports = {
  PACKAGE,
  SERVICE,
  SCHEMA_VERSION,
  GAME_VERSION,
  ENUMS,
  MESSAGES
};
