import { z } from "zod";
export const PROTOCOL_VERSION = 1 as const;
export const LanguageSchema = z.enum(["auto", "en", "ml"]);
export type Language = z.infer<typeof LanguageSchema>;
export const LocationSchema = z
  .object({
    kind: z.enum(["airport", "city"]),
    canonical: z.string().min(1).max(100),
    spoken: z.string().min(1).max(200),
  })
  .strict();
export const PortalIdSchema = z.enum(["alhind", "flycreative"]);
export type PortalId = z.infer<typeof PortalIdSchema>;
export const PortalReferenceSchema = z
  .object({
    id: PortalIdSchema,
    spoken: z.string().min(1).max(100),
  })
  .strict();
export type PortalReference = z.infer<typeof PortalReferenceSchema>;
export const FlightDraftSchema = z
  .object({
    type: z.literal("flight_search"),
    portals: z.array(PortalIdSchema).min(1).max(2).optional(),
    portal: PortalReferenceSchema.nullable(),
    origin: LocationSchema.nullable(),
    destination: LocationSchema.nullable(),
    dateExpression: z.string().max(200).nullable(),
    departureDate: z.string().nullable(),
    timePreference: z.enum(["any", "morning", "afternoon", "evening", "night"]),
  })
  .strict();
export type FlightDraft = z.infer<typeof FlightDraftSchema>;
export type FlightSearchTask = Omit<
  FlightDraft,
  "origin" | "destination" | "departureDate"
> & {
  origin: z.infer<typeof LocationSchema>;
  destination: z.infer<typeof LocationSchema>;
  departureDate: string;
  timezone: string;
};
export const OpenPortalDraftSchema = z
  .object({
    type: z.literal("open_portal"),
    portal: PortalReferenceSchema.nullable(),
  })
  .strict();
export type OpenPortalDraft = z.infer<typeof OpenPortalDraftSchema>;
export const OpenPortalTaskSchema = z
  .object({
    type: z.literal("open_portal"),
    portal: PortalReferenceSchema,
  })
  .strict();
export type OpenPortalTask = z.infer<typeof OpenPortalTaskSchema>;
export const FlightSearchTaskSchema = z
  .object({
    type: z.literal("flight_search"),
    portals: z.array(PortalIdSchema).min(1).max(2).optional(),
    portal: PortalReferenceSchema.nullable(),
    origin: LocationSchema,
    destination: LocationSchema,
    dateExpression: z.string().max(200).nullable(),
    departureDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .refine(
        (value) =>
          !Number.isNaN(Date.parse(value)) &&
          new Date(value).toISOString().slice(0, 10) === value,
        "Invalid calendar date",
      ),
    timePreference: z.enum(["any", "morning", "afternoon", "evening", "night"]),
    timezone: z.string().min(1).max(100),
  })
  .strict();
export const FlightResultSchema = z
  .object({
    airline: z.string().min(1).max(100),
    flightNumber: z.string().min(1).max(30),
    departure: z.string().min(1).max(100),
    arrival: z.string().min(1).max(100),
    price: z.number().nonnegative(),
    currency: z.string().regex(/^[A-Z]{3}$/),
    durationMinutes: z.number().int().nonnegative().nullable().optional(),
    stops: z.number().int().nonnegative().nullable().optional(),
    cabin: z.string().min(1).max(50).nullable().optional(),
    fareFamily: z.string().min(1).max(100).nullable().optional(),
    refundable: z.boolean().nullable().optional(),
    baggage: z.string().min(1).max(100).nullable().optional(),
    seatsRemaining: z.number().int().nonnegative().nullable().optional(),
  })
  .strict();
export type FlightResult = z.infer<typeof FlightResultSchema>;
export const PassengerMixSchema = z
  .object({
    adults: z.number().int().nonnegative(),
    children: z.number().int().nonnegative(),
    infants: z.number().int().nonnegative(),
  })
  .strict();
export const FlightOfferSchema = FlightResultSchema.extend({
  portalId: PortalIdSchema,
  offerRef: z.string().min(1).max(200).nullable(),
  itineraryKey: z.string().min(1).max(500),
  origin: z.string().regex(/^[A-Z]{3}$/),
  destination: z.string().regex(/^[A-Z]{3}$/),
  departureDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  flightNumbers: z.array(z.string().min(1).max(30)).min(1).max(8),
  marketingAirline: z.string().min(1).max(100),
  operatingAirlines: z.array(z.string().min(1).max(100)).max(8),
  durationMinutes: z.number().int().nonnegative().nullable(),
  stops: z.number().int().nonnegative().nullable(),
  cabin: z.string().min(1).max(50).nullable(),
  fareFamily: z.string().min(1).max(100).nullable(),
  refundable: z.boolean().nullable(),
  baggage: z.string().min(1).max(100).nullable(),
  seatsRemaining: z.number().int().nonnegative().nullable(),
  passengers: PassengerMixSchema,
  priceScope: z.enum(["total", "per_passenger", "unknown"]),
  sourceUrl: z.string().min(1).max(1000),
  observedAt: z.string().datetime(),
  missingFields: z.array(z.string().min(1).max(50)).max(20),
}).strict();
export type FlightOffer = z.infer<typeof FlightOfferSchema>;
export interface PreferredAirlineOffer {
  airline: string;
  offer: FlightOffer;
}
export interface FlightOfferSummary {
  lowestOverall: FlightOffer | null;
  lowestByPreferredAirline: PreferredAirlineOffer[];
  comparedCurrency: string | null;
  warnings: string[];
}
export interface FlightResultSet {
  results: FlightOffer[];
  sourceUrl: string;
  observedAt: string;
  summary?: FlightOfferSummary;
}
export interface FlightComparisonRow {
  id: string;
  offers: FlightOffer[];
  comparable: boolean;
  reasons: string[];
  cheapest: FlightOffer | null;
  savings: number | null;
  /** Listed-price difference; does not imply equivalent fare conditions. */
  priceDifference: number | null;
}
export interface FlightComparison {
  rows: FlightComparisonRow[];
  summary: FlightOfferSummary;
}
export interface SearchCriteria {
  origin: string;
  destination: string;
  departureDate: string;
  timezone: string;
  timePreference: FlightSearchTask["timePreference"];
  passengers: z.infer<typeof PassengerMixSchema>;
  cabin: string;
}
export interface PortalSearchState {
  status:
    | "not_started"
    | "searching"
    | "waiting_for_user"
    | "completed"
    | "failed"
    | "cancelled";
  fares: FlightOffer[];
  startedAt: string | null;
  finishedAt: string | null;
  observedAt: string | null;
  error: string | null;
}
export interface FlightSearchSession {
  id: string;
  criteria: SearchCriteria;
  createdAt: string;
  updatedAt: string;
  portals: Record<PortalId, PortalSearchState>;
  comparison: FlightComparison;
}
export interface AutomationState {
  status: "idle" | "running" | "waiting_for_user" | "completed" | "failed";
  taskId: string | null;
  portalId: PortalId | null;
  actions: string[];
  resultSet: FlightResultSet | null;
}
export const IntentResultSchema = z
  .object({
    status: z.enum(["ready", "clarification", "unsupported"]),
    task: z
      .discriminatedUnion("type", [FlightDraftSchema, OpenPortalDraftSchema])
      .nullable(),
    message: z.string().max(500),
  })
  .strict();
export type IntentResult = z.infer<typeof IntentResultSchema>;
export type FlightMemoryField =
  "portal" | "origin" | "destination" | "departureDate" | "timePreference";
export type FieldProvenance = "explicit" | "inherited" | "default";
export interface RememberedFlight {
  draft: FlightDraft;
  state: "validated" | "clarification";
  updatedAt: string;
  provenance: Partial<Record<FlightMemoryField, FieldProvenance>>;
}
export interface ConversationContext {
  lastFlight: RememberedFlight | null;
  pendingFlight: RememberedFlight | null;
}
export interface TaskEnvelope<T = unknown> {
  id: string;
  revision: number;
  type: string;
  status: "review" | "confirmed";
  payload: T;
}
export interface CommandContext {
  capturedAt: string;
  timezone: string;
  conversation?: ConversationContext;
}
export interface Transcript {
  text: string;
  language: string;
  languageProbability: number | null;
  durationSeconds: number;
  inferenceMs: number;
}
export interface SpeechInfo {
  model: string;
  device: string;
  requestedComputeType: string;
  computeType: string;
  fallback: boolean;
  loadMs: number;
}
export type Stage =
  | "initializing"
  | "idle"
  | "recording"
  | "transcribing"
  | "parsing"
  | "clarification"
  | "awaiting_confirmation"
  | "confirmed"
  | "opening_portal"
  | "searching"
  | "waiting_for_user"
  | "results"
  | "cancelled"
  | "error";
export interface Snapshot {
  searchSession?: FlightSearchSession | null;
  stage: Stage;
  revision: number;
  transcript: string;
  originalTranscript: string;
  /** Ephemeral local UI preview; never include in diagnostics or intent prompts. */
  otpPreview?: string;
  language: Language;
  context: CommandContext | null;
  task: TaskEnvelope | null;
  message: string;
  speech: SpeechInfo | null;
  timings: { transcriptionMs?: number; parsingMs?: number };
  parserConfigured: boolean;
  automation: AutomationState;
}
export interface SpeechToText {
  initialize(signal: AbortSignal): Promise<SpeechInfo>;
  transcribe(
    audioPath: string,
    language: Language,
    signal: AbortSignal,
  ): Promise<Transcript>;
  close(): Promise<void>;
}
export interface IntentParser {
  parse(
    text: string,
    context: CommandContext,
    signal: AbortSignal,
  ): Promise<IntentResult>;
}
export interface Clock {
  now(): Date;
  timezone(): string;
}
export interface OperationalEvent {
  name: "state" | "duration" | "failure";
  stage?: Stage;
  durationMs?: number;
  code?: string;
  revision: number;
}
export interface EventSink {
  emit(event: OperationalEvent): void;
}
// V1: candidates are application-owned, not executable model output.
export interface Observation {
  id: string;
  capturedAt: string;
  facts: Readonly<Record<string, unknown>>;
}
export interface CandidateAction {
  id: string;
  observationId: string;
  description: string;
  consequence: "read" | "reversible" | "requires_confirmation";
}
export type Decision =
  | {
      kind: "selected";
      candidateId: string;
      confidence: number;
      /** Candidate probabilities; review/stop mass is omitted, not renormalized. */
      probabilities: Record<string, number>;
    }
  | { kind: "review" | "stop"; reason: string };
export interface DecisionProvider {
  select(
    task: TaskEnvelope,
    observation: Observation,
    candidates: readonly CandidateAction[],
    signal: AbortSignal,
  ): Promise<Decision>;
}
export interface AutomationDriver {
  observe(signal: AbortSignal): Promise<Observation>;
  candidates(
    task: TaskEnvelope,
    observation: Observation,
  ): Promise<readonly CandidateAction[]>;
  execute(
    candidateId: string,
    observationId: string,
    signal: AbortSignal,
  ): Promise<{ executionId: string }>;
  verify(
    executionId: string,
    signal: AbortSignal,
  ): Promise<{ satisfied: boolean; observation: Observation }>;
}
export type AutomationStepResult =
  | {
      kind: "advanced";
      candidateId: string;
      executionId: string;
      observation: Observation;
    }
  | { kind: "review" | "stop"; reason: string; observation: Observation };
export const RequestSchema = z
  .object({
    v: z.literal(1),
    id: z.string().min(1).max(100),
    method: z.enum([
      "initialize",
      "snapshot",
      "begin",
      "transcribe",
      "edit",
      "parse",
      "confirm",
      "resume_automation",
      "provide_otp",
      "cancel_otp_dialog",
      "cancel",
      "capture_error",
      "shutdown",
    ]),
    params: z.record(z.unknown()).default({}),
  })
  .strict();
export type Request = z.infer<typeof RequestSchema>;
export const TranscriptSchema = z
  .object({
    text: z.string().max(20000),
    language: z.string(),
    languageProbability: z.number().min(0).max(1).nullable(),
    durationSeconds: z.number().nonnegative(),
    inferenceMs: z.number().nonnegative(),
  })
  .strict();
export const SpeechInfoSchema = z
  .object({
    model: z.string(),
    device: z.string(),
    requestedComputeType: z.string(),
    computeType: z.string(),
    fallback: z.boolean(),
    loadMs: z.number().nonnegative(),
  })
  .strict();
