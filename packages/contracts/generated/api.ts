export interface paths {
    "/v1/projects/{project}/origin-pools": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["acceptance1"];
        put?: never;
        post: operations["acceptance2"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{project}/origin-pools/{pool}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["acceptance3"];
        put: operations["acceptance4"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{project}/origin-pools/{pool}/approve": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["acceptance5"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{project}/origin-pools/{pool}/revisions/{generation}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["acceptance6"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{project}/origin-pools/{pool}/preview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["acceptance7"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{project}/origin-pools/{pool}/endpoints": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["acceptance8"];
        put?: never;
        post: operations["acceptance9"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{project}/origin-pools/{pool}/endpoints/{endpoint}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["acceptance10"];
        put: operations["acceptance11"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{project}/origin-pools/{pool}/endpoints/{endpoint}/revisions/{generation}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["acceptance12"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/organizations/{org}/audit": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["acceptance13"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{project}/domains/{id}/reverify": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["acceptance14"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{project}/routes/{id}/retire": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["acceptance15"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{project}/routes/{id}/preview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["acceptance16"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{project}/origins/{id}/preview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["acceptance17"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{project}/policies/{id}/preview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["acceptance18"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/session": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["management1"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/logout": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["management2"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/organizations": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["management3"];
        put?: never;
        post: operations["management4"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/organizations/{org}/projects": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["management5"];
        put?: never;
        post: operations["management6"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/organizations/{org}/members": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["management7"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/organizations/{org}/members/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["management8"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{project}/audit": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["management9"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{project}/domains": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["management10"];
        put?: never;
        post: operations["management11"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{project}/domains/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["management12"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{project}/domains/{id}/revisions/{generation}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["management13"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{project}/origins": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["management14"];
        put?: never;
        post: operations["management15"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{project}/origins/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["management16"];
        put: operations["management17"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{project}/origins/{id}/revisions/{generation}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["management18"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{project}/policies": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["management19"];
        put?: never;
        post: operations["management20"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{project}/policies/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["management21"];
        put: operations["management22"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{project}/policies/{id}/revisions/{generation}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["management23"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{project}/routes": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["management24"];
        put?: never;
        post: operations["management25"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{project}/routes/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["management26"];
        put: operations["management27"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{project}/routes/{id}/revisions/{generation}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["management28"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{project}/domains/{id}/verifications": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["management29"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{project}/domain-verifications/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["management30"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{project}/routes/{id}/approve": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["management31"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/login": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["beginManagementLogin"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/callback": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["completeManagementLogin"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/healthz": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getHealth"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/readyz": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getReadiness"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{project}/publications/preview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["previewConfigurationPublication"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{project}/publications": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["approveConfigurationPublication"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{project}/publications/rollback": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["rollbackConfigurationPublication"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{project}/certificates": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listCertificates"];
        put?: never;
        post: operations["createCertificate"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{project}/certificates/{id}/rotate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["rotateCertificate"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{project}/api-keys": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listApiKeys"];
        put?: never;
        post: operations["createApiKey"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{project}/api-keys/{id}/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["revokeApiKey"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{project}/rate-limits": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listRateLimitPolicies"];
        put?: never;
        post: operations["upsertRateLimitPolicy"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{project}/nodes": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listEdgeNodes"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{project}/usage": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getProjectUsageSummary"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/internal/nodes/heartbeat": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["postInternalNodeHeartbeat"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/internal/usage": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["postInternalUsage"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/metrics": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getMetrics"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        OriginPool: {
            /** Format: uuid */
            id: string;
            /** Format: uuid */
            project_id: string;
            name: string;
            /** @enum {string} */
            state: "active" | "disabled" | "retired";
            generation: number;
            /** Format: date-time */
            created_at: string;
        };
        OriginEndpoint: {
            /** Format: uuid */
            id: string;
            /** Format: uuid */
            pool_id: string;
            /** Format: uuid */
            project_id: string;
            /** Format: uri */
            url: string;
            hostname: string;
            /** @enum {integer} */
            port: 443;
            /** @enum {string} */
            state: "active" | "disabled" | "retired";
            generation: number;
            /** Format: date-time */
            created_at: string;
        };
        PoolRevision: {
            pool: components["schemas"]["OriginPool"];
            endpoints: components["schemas"]["OriginEndpoint"][];
        };
        PoolCreate: {
            name: string;
        };
        PoolUpdate: {
            name: string;
            /** @enum {string} */
            state: "active" | "disabled" | "retired";
        };
        EndpointUpdate: {
            /** Format: uri */
            url: string;
            /** @enum {string} */
            state: "active" | "disabled" | "retired";
        };
        FieldChange: {
            field: string;
            before: unknown;
            after: unknown;
        };
        RevisionPreview: {
            from: components["schemas"]["ManagementResource"];
            to: components["schemas"]["ManagementResource"];
            changes: components["schemas"]["FieldChange"][];
            approvable: boolean;
            reasons: string[];
        };
        PoolPreview: {
            from: components["schemas"]["PoolRevision"];
            to: components["schemas"]["PoolRevision"];
            changes: components["schemas"]["FieldChange"][];
        };
        ManagementPrincipal: {
            issuer: string;
            subject: string;
        };
        ManagementID: {
            /** Format: uuid */
            id: string;
        };
        ManagementStatus: {
            status: string;
        };
        ManagementName: {
            name: string;
        };
        ManagementMember: {
            issuer: string;
            subject: string;
            /** @enum {string} */
            role?: "owner" | "admin" | "security-admin" | "developer" | "billing-admin" | "viewer";
        };
        ManagementOrganization: {
            /** Format: uuid */
            id: string;
            name: string;
            role: string;
        };
        ManagementProject: {
            /** Format: uuid */
            id: string;
            /** Format: uuid */
            organization_id: string;
            name: string;
        };
        OriginSpec: {
            /** Format: uri */
            url: string;
        };
        PolicySpec: {
            /** @enum {boolean} */
            auth_required: true;
            /** Format: uri */
            jwt_issuer: string;
            jwt_audience: string;
        };
        RouteSpec: {
            /** Format: uuid */
            origin_pool_id?: string;
            /** Format: uuid */
            domain_id: string;
            /** Format: uuid */
            origin_id?: string;
            /** Format: uuid */
            policy_id: string;
            path: string;
            methods: ("GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE" | "OPTIONS")[];
        } & (unknown | unknown);
        DomainInput: {
            hostname: string;
        };
        DomainClaim: {
            generation?: number;
            /** Format: uuid */
            id: string;
            /** Format: uuid */
            project_id: string;
            hostname: string;
            /** @enum {string} */
            state: "pending" | "verified" | "active" | "failed" | "expired";
            /** Format: date-time */
            expires_at: string;
            txt_name: string;
            proof?: string;
        };
        ManagementResource: {
            /** Format: uuid */
            id: string;
            /** Format: uuid */
            project_id: string;
            /** @enum {string} */
            kind: "domain" | "origin" | "policy" | "route";
            generation: number;
            spec: {
                [key: string]: unknown;
            };
        };
        VerificationJob: {
            /** Format: uuid */
            id: string;
            /** Format: uuid */
            project_id: string;
            /** Format: uuid */
            domain_id: string;
            /** @enum {string} */
            state: "pending" | "running" | "succeeded" | "failed";
            attempts: number;
        };
        RouteApproval: {
            decision_id?: number;
            origin_pool_generation?: number;
            /** Format: uuid */
            route_id: string;
            route_generation: number;
            origin_generation: number;
            policy_generation: number;
        };
        AuditEvent: {
            sequence: number;
            action: string;
            /** @enum {string} */
            outcome: "allowed" | "denied";
            /** Format: date-time */
            at: string;
        };
        ErrorDetail: {
            code: string;
            message: string;
            /** Format: uuid */
            request_id: string;
        };
        ErrorEnvelope: {
            error: components["schemas"]["ErrorDetail"];
        };
        Health: {
            /** @enum {string} */
            service: "control-api";
            /** @enum {string} */
            status: "alive";
        };
        SnapshotV1Domain: {
            id: string;
            tenant_id: string;
            hostname: string;
            verified_until: string;
        };
        SnapshotV1Endpoint: {
            id: string;
            tenant_id: string;
            url: string;
            generation: number;
        };
        SnapshotV1Pool: {
            id: string;
            tenant_id: string;
            generation: number;
            endpoints: components["schemas"]["SnapshotV1Endpoint"][];
        };
        SnapshotV1Policy: {
            id: string;
            tenant_id: string;
            generation: number;
            /** @enum {unknown} */
            auth_required: true;
            jwt_issuer: string;
            jwt_audience: string;
        };
        SnapshotV1Route: {
            id: string;
            tenant_id: string;
            generation: number;
            domain_id: string;
            origin_pool_id: string;
            policy_id: string;
            path: string;
            methods: ("GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE" | "OPTIONS")[];
        };
        SnapshotV1Tenant: {
            id: string;
            domains: components["schemas"]["SnapshotV1Domain"][] | null;
            origin_pools: components["schemas"]["SnapshotV1Pool"][] | null;
            policies: components["schemas"]["SnapshotV1Policy"][] | null;
            routes: components["schemas"]["SnapshotV1Route"][] | null;
        };
        SnapshotV1Payload: {
            tenants: components["schemas"]["SnapshotV1Tenant"][] | null;
        };
        PublicationPreview: {
            payload: components["schemas"]["SnapshotV1Payload"];
            digest: string;
        };
        Publication: {
            /** Format: uuid */
            deployment_id: string;
            generation: number;
            payload_digest: string;
            rollback_of?: number;
        };
        PublicationRequest: {
            digest: string;
            ttl_seconds: number;
        };
        PublicationRollbackRequest: {
            generation: number;
            ttl_seconds: number;
        };
        TLSCertificate: {
            /** Format: uuid */
            id: string;
            /** Format: uuid */
            tenant_id: string;
            /** Format: uuid */
            domain_id: string;
            fingerprint_sha256: string;
            subject_alt_names: string[];
            issuer: string;
            /** Format: date-time */
            not_before: string;
            /** Format: date-time */
            not_after: string;
            /** @enum {string} */
            status: "pending" | "active" | "rotated" | "revoked" | "expired";
            secret_ref: string;
            /** Format: uuid */
            rotated_from_id?: string;
            is_expiring_soon: boolean;
            /** Format: date-time */
            created_at: string;
            /** Format: date-time */
            updated_at: string;
        };
        TLSCertificateCreate: {
            /** Format: uuid */
            domain_id: string;
            fingerprint_sha256: string;
            subject_alt_names: string[];
            issuer: string;
            /** Format: date-time */
            not_before: string;
            /** Format: date-time */
            not_after: string;
            secret_ref: string;
            /** @enum {string} */
            status?: "pending" | "active";
        };
        TLSCertificateRotate: {
            fingerprint_sha256: string;
            subject_alt_names?: string[];
            issuer: string;
            /** Format: date-time */
            not_before: string;
            /** Format: date-time */
            not_after: string;
            secret_ref: string;
        };
        APIKey: {
            /** Format: uuid */
            id: string;
            /** Format: uuid */
            tenant_id: string;
            name: string;
            key_prefix: string;
            scopes: string[];
            /** Format: date-time */
            expires_at?: string;
            /** Format: date-time */
            revoked_at?: string;
            created_by: string;
            /** Format: date-time */
            created_at: string;
        };
        APIKeyCreateRequest: {
            name: string;
            scopes: string[];
            /** Format: date-time */
            expires_at?: string;
        };
        APIKeyCreateResponse: {
            /** Format: uuid */
            id: string;
            /** Format: uuid */
            tenant_id: string;
            name: string;
            key_prefix: string;
            scopes: string[];
            /** Format: date-time */
            expires_at?: string;
            /** Format: date-time */
            revoked_at?: string;
            created_by: string;
            /** Format: date-time */
            created_at: string;
            token?: string;
        };
        RateLimitPolicy: {
            /** Format: uuid */
            id: string;
            /** Format: uuid */
            tenant_id: string;
            policy_id: string;
            requests_per_minute: number;
            burst: number;
            /** @enum {string} */
            fail_mode: "closed" | "local_fallback";
            /** Format: date-time */
            created_at: string;
            /** Format: date-time */
            updated_at: string;
        };
        RateLimitPolicyUpsert: {
            policy_id: string;
            requests_per_minute: number;
            burst: number;
            /** @enum {string} */
            fail_mode: "closed" | "local_fallback";
        };
        EdgeNode: {
            node_id: string;
            /** Format: uuid */
            deployment_id: string;
            tenant_scope: string[];
            applied_generation: number;
            published_generation: number;
            generation_drift: number;
            is_drifted: boolean;
            lkg_active: boolean;
            /** @enum {string} */
            status: "healthy" | "degraded" | "drifted" | "offline" | "bootstrapping";
            /** Format: date-time */
            last_seen_at: string;
            /** Format: date-time */
            updated_at: string;
        };
        EdgeNodeHeartbeatRequest: {
            node_id: string;
            /** Format: uuid */
            deployment_id: string;
            tenant_scope: string[];
            applied_generation: number;
            lkg_active: boolean;
            /** @enum {string} */
            status: "healthy" | "degraded" | "drifted" | "offline" | "bootstrapping";
            /** Format: date-time */
            last_seen_at: string;
        };
        UsageIngestRequest: {
            /** Format: uuid */
            tenant_id: string;
            /** Format: uuid */
            route_id?: string;
            dedupe_id: string;
            request_count: number;
            bytes_in: number;
            bytes_out: number;
            status_2xx: number;
            status_4xx: number;
            status_5xx: number;
            /** Format: date-time */
            window_start: string;
        };
        UsageIngestResponse: {
            dedupe_id: string;
            accepted: boolean;
            deduplicated: boolean;
        };
        UsageSummary: {
            /** Format: uuid */
            tenant_id: string;
            request_count: number;
            bytes_in: number;
            bytes_out: number;
            status_2xx: number;
            status_4xx: number;
            status_5xx: number;
            entry_count: number;
        };
    };
    responses: {
        /** @description A bounded error with server-generated correlation UUID */
        Unavailable: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["ErrorEnvelope"];
            };
        };
    };
    parameters: never;
    requestBodies: never;
    headers: never;
    pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
    acceptance1: {
        parameters: {
            query?: {
                after?: string;
                limit?: number;
            };
            header?: never;
            path: {
                project: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OriginPool"][];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    acceptance2: {
        parameters: {
            query?: never;
            header: {
                Origin: string;
                "X-CSRF-Token": string;
                "Idempotency-Key": string;
            };
            path: {
                project: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PoolCreate"];
            };
        };
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OriginPool"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    acceptance3: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project: string;
                pool: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoolRevision"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    acceptance4: {
        parameters: {
            query?: never;
            header: {
                Origin: string;
                "X-CSRF-Token": string;
                "If-Match": string;
            };
            path: {
                project: string;
                pool: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PoolUpdate"];
            };
        };
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoolRevision"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    acceptance5: {
        parameters: {
            query?: never;
            header: {
                Origin: string;
                "X-CSRF-Token": string;
                "If-Match": string;
            };
            path: {
                project: string;
                pool: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoolRevision"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    acceptance6: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project: string;
                pool: string;
                generation: number;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoolRevision"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    acceptance7: {
        parameters: {
            query: {
                from: number;
                to: number;
            };
            header?: never;
            path: {
                project: string;
                pool: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoolPreview"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    acceptance8: {
        parameters: {
            query?: {
                after?: string;
                limit?: number;
            };
            header?: never;
            path: {
                project: string;
                pool: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OriginEndpoint"][];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    acceptance9: {
        parameters: {
            query?: never;
            header: {
                Origin: string;
                "X-CSRF-Token": string;
                "If-Match": string;
                "Idempotency-Key": string;
            };
            path: {
                project: string;
                pool: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["OriginSpec"];
            };
        };
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OriginEndpoint"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    acceptance10: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project: string;
                pool: string;
                endpoint: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OriginEndpoint"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    acceptance11: {
        parameters: {
            query?: never;
            header: {
                Origin: string;
                "X-CSRF-Token": string;
                "If-Match": string;
            };
            path: {
                project: string;
                pool: string;
                endpoint: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["EndpointUpdate"];
            };
        };
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OriginEndpoint"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    acceptance12: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project: string;
                pool: string;
                endpoint: string;
                generation: number;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OriginEndpoint"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    acceptance13: {
        parameters: {
            query?: {
                after?: string;
                limit?: number;
            };
            header?: never;
            path: {
                org: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AuditEvent"][];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    acceptance14: {
        parameters: {
            query?: never;
            header: {
                Origin: string;
                "X-CSRF-Token": string;
                "If-Match": string;
            };
            path: {
                project: string;
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DomainClaim"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    acceptance15: {
        parameters: {
            query?: never;
            header: {
                Origin: string;
                "X-CSRF-Token": string;
                "If-Match": string;
            };
            path: {
                project: string;
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ManagementStatus"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    acceptance16: {
        parameters: {
            query: {
                from: number;
                to: number;
            };
            header?: never;
            path: {
                project: string;
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RevisionPreview"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    acceptance17: {
        parameters: {
            query: {
                from: number;
                to: number;
            };
            header?: never;
            path: {
                project: string;
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RevisionPreview"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    acceptance18: {
        parameters: {
            query: {
                from: number;
                to: number;
            };
            header?: never;
            path: {
                project: string;
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RevisionPreview"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    management1: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ManagementPrincipal"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    management2: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
                Origin: string;
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ManagementStatus"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    management3: {
        parameters: {
            query?: {
                after?: string;
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ManagementOrganization"][];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    management4: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
                Origin: string;
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ManagementName"];
            };
        };
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ManagementID"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    management5: {
        parameters: {
            query?: {
                after?: string;
                limit?: number;
            };
            header?: never;
            path: {
                org: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ManagementProject"][];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    management6: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
                Origin: string;
            };
            path: {
                org: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ManagementName"];
            };
        };
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ManagementID"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    management7: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
                Origin: string;
            };
            path: {
                org: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ManagementMember"];
            };
        };
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ManagementStatus"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    management8: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
                Origin: string;
            };
            path: {
                org: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ManagementMember"];
            };
        };
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ManagementStatus"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    management9: {
        parameters: {
            query?: {
                after?: string;
                limit?: number;
            };
            header?: never;
            path: {
                project: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AuditEvent"][];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    management10: {
        parameters: {
            query?: {
                after?: string;
                limit?: number;
            };
            header?: never;
            path: {
                project: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ManagementResource"][];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    management11: {
        parameters: {
            query?: never;
            header: {
                "Idempotency-Key": string;
                "X-CSRF-Token": string;
                Origin: string;
            };
            path: {
                project: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["DomainInput"];
            };
        };
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DomainClaim"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    management12: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project: string;
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DomainClaim"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    management13: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project: string;
                id: string;
                generation: number;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ManagementResource"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    management14: {
        parameters: {
            query?: {
                after?: string;
                limit?: number;
            };
            header?: never;
            path: {
                project: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ManagementResource"][];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    management15: {
        parameters: {
            query?: never;
            header: {
                "Idempotency-Key": string;
                "X-CSRF-Token": string;
                Origin: string;
            };
            path: {
                project: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["OriginSpec"];
            };
        };
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ManagementResource"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    management16: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project: string;
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ManagementResource"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    management17: {
        parameters: {
            query?: never;
            header: {
                "If-Match": string;
                "X-CSRF-Token": string;
                Origin: string;
            };
            path: {
                project: string;
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["OriginSpec"];
            };
        };
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ManagementResource"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    management18: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project: string;
                id: string;
                generation: number;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ManagementResource"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    management19: {
        parameters: {
            query?: {
                after?: string;
                limit?: number;
            };
            header?: never;
            path: {
                project: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ManagementResource"][];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    management20: {
        parameters: {
            query?: never;
            header: {
                "Idempotency-Key": string;
                "X-CSRF-Token": string;
                Origin: string;
            };
            path: {
                project: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PolicySpec"];
            };
        };
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ManagementResource"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    management21: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project: string;
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ManagementResource"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    management22: {
        parameters: {
            query?: never;
            header: {
                "If-Match": string;
                "X-CSRF-Token": string;
                Origin: string;
            };
            path: {
                project: string;
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PolicySpec"];
            };
        };
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ManagementResource"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    management23: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project: string;
                id: string;
                generation: number;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ManagementResource"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    management24: {
        parameters: {
            query?: {
                after?: string;
                limit?: number;
            };
            header?: never;
            path: {
                project: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ManagementResource"][];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    management25: {
        parameters: {
            query?: never;
            header: {
                "Idempotency-Key": string;
                "X-CSRF-Token": string;
                Origin: string;
            };
            path: {
                project: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RouteSpec"];
            };
        };
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ManagementResource"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    management26: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project: string;
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ManagementResource"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    management27: {
        parameters: {
            query?: never;
            header: {
                "If-Match": string;
                "X-CSRF-Token": string;
                Origin: string;
            };
            path: {
                project: string;
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RouteSpec"];
            };
        };
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ManagementResource"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    management28: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project: string;
                id: string;
                generation: number;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ManagementResource"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    management29: {
        parameters: {
            query?: never;
            header: {
                "X-CSRF-Token": string;
                Origin: string;
            };
            path: {
                project: string;
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["VerificationJob"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    management30: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project: string;
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["VerificationJob"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    management31: {
        parameters: {
            query?: never;
            header: {
                "If-Match": string;
                "X-CSRF-Token": string;
                Origin: string;
            };
            path: {
                project: string;
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful local management operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RouteApproval"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    beginManagementLogin: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Redirect to configured OIDC authorization endpoint; sets Secure HttpOnly SameSite=Lax browser binding cookie */
            302: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    completeManagementLogin: {
        parameters: {
            query: {
                state: string;
                code: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Authenticated; sets Secure session cookie and session-bound CSRF cookie */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ManagementStatus"];
                };
            };
            401: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    getHealth: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Process alive, not a readiness assertion */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Health"];
                };
            };
        };
    };
    getReadiness: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description A bounded error with server-generated correlation UUID */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorEnvelope"];
                };
            };
        };
    };
    previewConfigurationPublication: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Authorized local configuration publication operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PublicationPreview"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    approveConfigurationPublication: {
        parameters: {
            query?: never;
            header: {
                "Idempotency-Key": string;
                "X-CSRF-Token": string;
                Origin: string;
            };
            path: {
                project: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PublicationRequest"];
            };
        };
        responses: {
            /** @description Authorized local configuration publication operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Publication"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    rollbackConfigurationPublication: {
        parameters: {
            query?: never;
            header: {
                "Idempotency-Key": string;
                "X-CSRF-Token": string;
                Origin: string;
            };
            path: {
                project: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PublicationRollbackRequest"];
            };
        };
        responses: {
            /** @description Authorized local configuration publication operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Publication"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    listCertificates: {
        parameters: {
            query?: {
                after?: string;
                limit?: number;
            };
            header?: never;
            path: {
                project: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful platform operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TLSCertificate"][];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    createCertificate: {
        parameters: {
            query?: never;
            header: {
                Origin: string;
                "X-CSRF-Token": string;
                "Idempotency-Key": string;
            };
            path: {
                project: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["TLSCertificateCreate"];
            };
        };
        responses: {
            /** @description Successful platform operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TLSCertificate"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    rotateCertificate: {
        parameters: {
            query?: never;
            header: {
                Origin: string;
                "X-CSRF-Token": string;
                "Idempotency-Key"?: string;
            };
            path: {
                project: string;
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["TLSCertificateRotate"];
            };
        };
        responses: {
            /** @description Successful platform operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TLSCertificate"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    listApiKeys: {
        parameters: {
            query?: {
                after?: string;
                limit?: number;
            };
            header?: never;
            path: {
                project: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful platform operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["APIKey"][];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    createApiKey: {
        parameters: {
            query?: never;
            header: {
                Origin: string;
                "X-CSRF-Token": string;
                "Idempotency-Key": string;
            };
            path: {
                project: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["APIKeyCreateRequest"];
            };
        };
        responses: {
            /** @description Successful platform operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["APIKeyCreateResponse"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    revokeApiKey: {
        parameters: {
            query?: never;
            header: {
                Origin: string;
                "X-CSRF-Token": string;
                "Idempotency-Key"?: string;
            };
            path: {
                project: string;
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful platform operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["APIKey"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    listRateLimitPolicies: {
        parameters: {
            query?: {
                after?: string;
                limit?: number;
            };
            header?: never;
            path: {
                project: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful platform operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RateLimitPolicy"][];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    upsertRateLimitPolicy: {
        parameters: {
            query?: never;
            header: {
                Origin: string;
                "X-CSRF-Token": string;
                "Idempotency-Key"?: string;
            };
            path: {
                project: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RateLimitPolicyUpsert"];
            };
        };
        responses: {
            /** @description Successful platform operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RateLimitPolicy"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    listEdgeNodes: {
        parameters: {
            query?: {
                after?: string;
                limit?: number;
            };
            header?: never;
            path: {
                project: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful platform operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["EdgeNode"][];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    getProjectUsageSummary: {
        parameters: {
            query?: {
                from?: string;
                to?: string;
            };
            header?: never;
            path: {
                project: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful platform operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UsageSummary"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    postInternalNodeHeartbeat: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["EdgeNodeHeartbeatRequest"];
            };
        };
        responses: {
            /** @description Successful platform operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["EdgeNode"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    postInternalUsage: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UsageIngestRequest"];
            };
        };
        responses: {
            /** @description Successful platform operation */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UsageIngestResponse"];
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
    getMetrics: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Prometheus text exposition metrics */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "text/plain": string;
                };
            };
            400: components["responses"]["Unavailable"];
            401: components["responses"]["Unavailable"];
            404: components["responses"]["Unavailable"];
            409: components["responses"]["Unavailable"];
            429: components["responses"]["Unavailable"];
            503: components["responses"]["Unavailable"];
        };
    };
}
