export declare const ALLOWED_RESOURCE_KINDS: readonly [
  "domains",
  "certificates",
  "origin-pools",
  "routes",
  "policies",
  "api-keys",
  "rate-limits",
  "nodes",
  "usage",
  "audit",
];

export declare const ALLOWED_MUTATION_ACTIONS: readonly [
  "domain.create",
  "certificate.create",
  "certificate.rotate",
  "origin-pool.create",
  "origin-pool.endpoint.create",
  "origin-pool.approve",
  "route.create",
  "route.approve",
  "route.retire",
  "policy.create",
  "api-key.create",
  "api-key.revoke",
  "rate-limit.create",
];

export type ResourceKind = (typeof ALLOWED_RESOURCE_KINDS)[number];
export type MutationAction = (typeof ALLOWED_MUTATION_ACTIONS)[number];

export interface ControlAuth {
  cookieHeader: string;
}

export interface MutationHeaders {
  origin: string;
  csrfToken: string;
  idempotencyKey: string;
  ifMatch?: string;
}

export interface Principal {
  issuer: string;
  subject: string;
}

export interface Organization {
  id: string;
  name: string;
  role: string;
}

export interface Project {
  id: string;
  organization_id: string;
  name: string;
}

export interface DomainClaim {
  id: string;
  project_id?: string;
  hostname: string;
  state: string;
  expires_at: string;
  txt_name?: string;
  proof?: string;
  generation: number;
}

export interface TlsCertificate {
  id: string;
  domain_id: string;
  hostname: string;
  secret_ref: string;
  status: string;
  expires_at: string;
  generation: number;
  issuer?: string;
}

export interface OriginEndpoint {
  id: string;
  pool_id?: string;
  url: string;
  state: string;
  generation: number;
}

export interface OriginPool {
  id: string;
  project_id?: string;
  name: string;
  state: string;
  generation: number;
  endpoints?: OriginEndpoint[];
}

export interface RouteItem {
  id: string;
  generation: number;
  approved_generation?: number;
  state?: string;
  spec?: {
    domain_id: string;
    origin_id?: string;
    origin_pool_id?: string;
    policy_id: string;
    path: string;
    methods: string[];
  };
  domain_id?: string;
  origin_pool_id?: string;
  policy_id?: string;
  path?: string;
  methods?: string[];
}

export interface PolicyItem {
  id: string;
  generation: number;
  name?: string;
  spec?: {
    auth_required: boolean;
    jwt_issuer?: string;
    jwt_audience?: string;
  };
  auth_required?: boolean;
  jwt_issuer?: string;
  jwt_audience?: string;
}

export interface ApiKeyItem {
  id: string;
  name?: string;
  prefix: string;
  scope: string;
  expires_at: string;
  revoked_at?: string | null;
  status?: string;
  token?: string;
}

export interface RateLimitPolicy {
  id: string;
  name: string;
  route_id?: string;
  rpm: number;
  burst: number;
  fail_mode: "fail_closed" | "fail_open";
  generation?: number;
}

export interface EdgeNodeHeartbeat {
  node_id: string;
  region?: string;
  applied_generation: number;
  target_generation: number;
  drifted: boolean;
  lkg_active: boolean;
  healthy: boolean;
  last_heartbeat_at: string;
  status?: string;
}

export interface UsageLedgerEntry {
  event_id?: string;
  route_id?: string;
  period?: string;
  window_start?: string;
  request_count: number;
  billed_units: number;
  status_2xx?: number;
  status_4xx?: number;
  status_5xx?: number;
  error_count?: number;
  bytes_in?: number;
  bytes_out?: number;
  reconciliation_state: string;
  updated_at?: string;
}

export interface UsageSummary {
  tenant_id?: string;
  total_requests: number;
  request_count?: number;
  billed_units: number;
  bytes_in?: number;
  bytes_out?: number;
  status_2xx?: number;
  status_4xx?: number;
  status_5xx?: number;
  entry_count?: number;
  reconciliation_state: string;
  entries?: UsageLedgerEntry[];
}

export interface AuditEvent {
  sequence: number;
  action: string;
  outcome: string;
  at: string;
  resource_id?: string;
}

export interface PublicationPreview {
  digest: string;
  payload: Record<string, unknown>;
}

export interface PublicationResult {
  deployment_id: string;
  generation: number;
  payload_digest: string;
  rollback_of?: number;
}

export interface OverviewResponse {
  connected: boolean;
  principal: Principal;
  organizations: Organization[];
  projects: Project[];
  activeProjectId: string | null;
  summary: {
    activeGeneration: number;
    activeDigest: string | null;
    previewError: string | null;
    domainCount: number;
    routeCount: number;
    expiringCertCount: number;
    certificateCount: number;
    nodeTotalCount: number;
    nodeDriftedCount: number;
    nodeLkgCount: number;
    totalRequests: number;
    billedUnits: number;
    reconciliationState: string;
  };
  nodes: EdgeNodeHeartbeat[];
  certificates: TlsCertificate[];
  domains: DomainClaim[];
  routes?: RouteItem[];
  usage?: UsageSummary | null;
}

export declare class ControlApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string);
}

export declare function redactErrorText(input: unknown): string;

export declare function validateControlApiUrl(
  rawUrl: string | undefined | null,
): { ok: true; baseUrl: string } | { ok: false; reason: string };

export declare function getControlApiConfig():
  { configured: true; baseUrl: string } | { configured: false; reason: string };

export declare function isValidUuid(value: unknown): value is string;

export declare function assertValidUuid(value: unknown, label?: string): string;

export declare function buildUpstreamUrl(baseUrl: string, path: string): string;

export declare function getSession(auth: ControlAuth): Promise<Principal>;
export declare function listOrganizations(
  auth: ControlAuth,
): Promise<Organization[]>;
export declare function listProjects(
  auth: ControlAuth,
  orgId: string,
): Promise<Project[]>;
export declare function listDomains(
  auth: ControlAuth,
  projectId: string,
): Promise<DomainClaim[]>;
export declare function createDomain(
  auth: ControlAuth,
  projectId: string,
  input: { hostname: string },
  mutation: MutationHeaders,
): Promise<DomainClaim>;
export declare function listCertificates(
  auth: ControlAuth,
  projectId: string,
): Promise<TlsCertificate[]>;
export declare function createCertificate(
  auth: ControlAuth,
  projectId: string,
  input: { domain_id: string; hostname: string; secret_ref: string },
  mutation: MutationHeaders,
): Promise<TlsCertificate>;
export declare function rotateCertificate(
  auth: ControlAuth,
  projectId: string,
  certificateId: string,
  input: { secret_ref?: string },
  mutation: MutationHeaders,
): Promise<TlsCertificate>;
export declare function listOriginPools(
  auth: ControlAuth,
  projectId: string,
): Promise<OriginPool[]>;
export declare function createOriginPool(
  auth: ControlAuth,
  projectId: string,
  input: { name: string },
  mutation: MutationHeaders,
): Promise<OriginPool>;
export declare function createOriginEndpoint(
  auth: ControlAuth,
  projectId: string,
  poolId: string,
  input: { url: string },
  expectedGeneration: number,
  mutation: MutationHeaders,
): Promise<OriginEndpoint>;
export declare function approveOriginPool(
  auth: ControlAuth,
  projectId: string,
  poolId: string,
  expectedGeneration: number,
  mutation: MutationHeaders,
): Promise<OriginPool>;
export declare function listRoutes(
  auth: ControlAuth,
  projectId: string,
): Promise<RouteItem[]>;
export declare function createRoute(
  auth: ControlAuth,
  projectId: string,
  input: {
    domain_id: string;
    origin_pool_id: string;
    policy_id: string;
    path: string;
    methods: string[];
  },
  mutation: MutationHeaders,
): Promise<RouteItem>;
export declare function approveRoute(
  auth: ControlAuth,
  projectId: string,
  routeId: string,
  expectedGeneration: number,
  mutation: MutationHeaders,
): Promise<unknown>;
export declare function retireRoute(
  auth: ControlAuth,
  projectId: string,
  routeId: string,
  expectedGeneration: number,
  mutation: MutationHeaders,
): Promise<{ status: string }>;
export declare function listPolicies(
  auth: ControlAuth,
  projectId: string,
): Promise<PolicyItem[]>;
export declare function createPolicy(
  auth: ControlAuth,
  projectId: string,
  input: { auth_required: boolean; jwt_issuer?: string; jwt_audience?: string },
  mutation: MutationHeaders,
): Promise<PolicyItem>;
export declare function listApiKeys(
  auth: ControlAuth,
  projectId: string,
): Promise<ApiKeyItem[]>;
export declare function createApiKey(
  auth: ControlAuth,
  projectId: string,
  input: { name: string; scope: string; expires_in_days?: number },
  mutation: MutationHeaders,
): Promise<ApiKeyItem>;
export declare function revokeApiKey(
  auth: ControlAuth,
  projectId: string,
  keyId: string,
  mutation: MutationHeaders,
): Promise<{ status: string }>;
export declare function listRateLimits(
  auth: ControlAuth,
  projectId: string,
): Promise<RateLimitPolicy[]>;
export declare function createRateLimit(
  auth: ControlAuth,
  projectId: string,
  input: {
    name: string;
    route_id?: string;
    rpm: number;
    burst: number;
    fail_mode: "fail_closed" | "fail_open";
  },
  mutation: MutationHeaders,
): Promise<RateLimitPolicy>;
export declare function previewPublication(
  auth: ControlAuth,
  projectId: string,
): Promise<PublicationPreview>;
export declare function publishPublication(
  auth: ControlAuth,
  projectId: string,
  input: { digest: string; ttl_seconds: number },
  mutation: MutationHeaders,
): Promise<PublicationResult>;
export declare function rollbackPublication(
  auth: ControlAuth,
  projectId: string,
  input: { generation: number; ttl_seconds: number },
  mutation: MutationHeaders,
): Promise<PublicationResult>;
export declare function listEdgeNodes(
  auth: ControlAuth,
  projectId: string,
): Promise<EdgeNodeHeartbeat[]>;
export declare function getUsageSummary(
  auth: ControlAuth,
  projectId: string,
): Promise<UsageSummary>;
export declare function listAuditEvents(
  auth: ControlAuth,
  projectId: string,
): Promise<AuditEvent[]>;
export declare function getConsoleOverview(
  auth: ControlAuth,
  requestedProjectId?: string,
): Promise<OverviewResponse>;
