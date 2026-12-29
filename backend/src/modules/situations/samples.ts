type Priority = 'critical' | 'high' | 'medium' | 'low';
type Status = 'open' | 'investigating' | 'mitigating' | 'resolved' | 'closed';
type Tag =
  | 'Security'
  | 'Infrastructure'
  | 'Network'
  | 'Database'
  | 'API'
  | 'Compliance'
  | 'Finance'
  | 'Operations'
  | 'Global'
  | 'Tech';

interface TimelineEvent {
  time: string;
  actor: string;
  message: string;
}

interface Situation {
  id: string;
  title: string;
  description: string;
  priority: Priority;
  status: Status;
  tags: Tag[];
  affectedSystems: string[];
  assignee: string;
  team: string;
  createdAt: string;
  updatedAt: string;
  timeline: TimelineEvent[];
}

// ── Mock data ──────────────────────────────────────────────────────────────────
export const SAMPLE_SITUATIONS: Situation[] = [
  {
    id: 'SIT-001',
    title: 'Production database cluster unresponsive',
    description:
      'Primary PostgreSQL cluster stopped accepting connections at 03:42 UTC. Replica promotion failed due to misconfigured failover timeout. API services are returning 503. Estimated 12 000 affected users.',
    priority: 'critical',
    status: 'mitigating',
    tags: ['Database', 'Infrastructure', 'Operations'],
    affectedSystems: ['db-primary-01', 'db-replica-02', 'api-gateway'],
    assignee: 'R. Chen',
    team: 'Platform',
    createdAt: '2026-03-25T03:42:00Z',
    updatedAt: '2026-03-25T04:18:00Z',
    timeline: [
      { time: '03:42', actor: 'Alert system', message: 'DB health check failed — no response from db-primary-01.' },
      { time: '03:44', actor: 'R. Chen', message: 'Acknowledged. Starting replica promotion procedure.' },
      { time: '03:52', actor: 'R. Chen', message: 'Replica promotion timed out — investigating failover config.' },
      { time: '04:05', actor: 'M. Okafor', message: 'Identified stale replication slot blocking promotion. Clearing now.' },
      { time: '04:18', actor: 'R. Chen', message: 'Replica promoted. Monitoring connection pool recovery.' },
    ],
  },
  {
    id: 'SIT-002',
    title: 'Credential stuffing attack on auth endpoints',
    description:
      'Automated login attempts detected from 340+ distinct IPs across 6 countries. Rate limiting is partially effective. 23 accounts confirmed compromised and locked.',
    priority: 'critical',
    status: 'investigating',
    tags: ['Security', 'Global'],
    affectedSystems: ['auth-service', 'user-db', 'waf'],
    assignee: 'S. Patel',
    team: 'Security',
    createdAt: '2026-03-25T01:15:00Z',
    updatedAt: '2026-03-25T04:00:00Z',
    timeline: [
      { time: '01:15', actor: 'WAF', message: 'Anomalous login spike detected — 8x baseline rate.' },
      { time: '01:18', actor: 'S. Patel', message: 'On call. Boosting rate limits and enabling geo-blocking.' },
      { time: '02:30', actor: 'S. Patel', message: '23 accounts with successful logins from blocked ranges — forced logout & lock.' },
      { time: '04:00', actor: 'S. Patel', message: 'Attack volume decreasing. Forensic review in progress.' },
    ],
  },
  {
    id: 'SIT-003',
    title: 'API Gateway p99 latency > 4 s',
    description:
      'Edge gateway latency SLO breached. Root cause traced to an upstream service returning large uncompressed payloads after a config deployment at 11:30.',
    priority: 'high',
    status: 'mitigating',
    tags: ['API', 'Tech'],
    affectedSystems: ['api-gateway', 'service-mesh', 'cdn-edge'],
    assignee: 'L. Torres',
    team: 'Engineering',
    createdAt: '2026-03-25T11:35:00Z',
    updatedAt: '2026-03-25T12:10:00Z',
    timeline: [
      { time: '11:35', actor: 'Alert system', message: 'p99 latency crossed 4 000 ms threshold.' },
      { time: '11:40', actor: 'L. Torres', message: 'Correlating with 11:30 config deployment.' },
      { time: '12:05', actor: 'L. Torres', message: 'Identified payload compression disabled in last deploy. Rolling back.' },
    ],
  },
  {
    id: 'SIT-004',
    title: 'Core network switch intermittent packet loss',
    description:
      'Switch sw-core-03 in datacenter EU-West reporting 3-8 % packet loss on uplinks. Traffic partially rerouted. Full failover would require maintenance window.',
    priority: 'high',
    status: 'investigating',
    tags: ['Network', 'Infrastructure'],
    affectedSystems: ['sw-core-03', 'dc-eu-west', 'bgp-peers'],
    assignee: 'A. Novak',
    team: 'Network Ops',
    createdAt: '2026-03-25T09:05:00Z',
    updatedAt: '2026-03-25T10:50:00Z',
    timeline: [
      { time: '09:05', actor: 'Monitoring', message: 'Packet-loss alert on sw-core-03 uplink-2.' },
      { time: '09:20', actor: 'A. Novak', message: 'Rerouted 60 % of traffic to backup path.' },
      { time: '10:50', actor: 'A. Novak', message: 'Vendor support engaged. Scheduling maintenance window.' },
    ],
  },
  {
    id: 'SIT-005',
    title: 'Authentication service elevated error rate',
    description:
      'OAuth token issuance failing for 4 % of requests due to connection pool exhaustion in the identity provider cluster.',
    priority: 'high',
    status: 'open',
    tags: ['Security', 'Tech'],
    affectedSystems: ['identity-provider', 'auth-service'],
    assignee: 'K. Müller',
    team: 'Platform',
    createdAt: '2026-03-25T13:22:00Z',
    updatedAt: '2026-03-25T13:22:00Z',
    timeline: [
      { time: '13:22', actor: 'Alert system', message: '4 % token issuance error rate — SLO breach.' },
    ],
  },
  {
    id: 'SIT-006',
    title: 'CDN cache poisoning attempt detected',
    description:
      'WAF logs show crafted cache-busting headers attempting to serve stale/malicious content to EU users. No confirmed cache entries compromised yet.',
    priority: 'high',
    status: 'investigating',
    tags: ['Security', 'Network', 'Global'],
    affectedSystems: ['cdn-eu', 'waf', 'origin-servers'],
    assignee: 'S. Patel',
    team: 'Security',
    createdAt: '2026-03-25T08:00:00Z',
    updatedAt: '2026-03-25T09:30:00Z',
    timeline: [
      { time: '08:00', actor: 'WAF', message: 'Suspicious cache-busting headers detected from 5 IPs.' },
      { time: '08:15', actor: 'S. Patel', message: 'IPs blocked. Scanning cached objects for anomalies.' },
      { time: '09:30', actor: 'S. Patel', message: 'No poisoned entries found. Continuing audit.' },
    ],
  },
  {
    id: 'SIT-007',
    title: 'SOX compliance — data export logs missing',
    description:
      'Scheduled export logs for the finance reporting service are absent for the past 3 days. Compliance team flagged it ahead of quarterly audit.',
    priority: 'medium',
    status: 'investigating',
    tags: ['Compliance', 'Finance'],
    affectedSystems: ['finance-reporting', 'audit-log-store'],
    assignee: 'D. Singh',
    team: 'Finance Eng',
    createdAt: '2026-03-24T16:00:00Z',
    updatedAt: '2026-03-25T09:00:00Z',
    timeline: [
      { time: '16:00', actor: 'Compliance', message: 'Missing export logs for 2026-03-21 to 2026-03-23 identified.' },
      { time: '09:00', actor: 'D. Singh', message: 'Log sink misconfiguration found. Re-ingesting archived data.' },
    ],
  },
  {
    id: 'SIT-008',
    title: 'Finance ETL pipeline stalled',
    description:
      'End-of-day ETL job has not completed in 18 hours. Downstream finance dashboards showing stale data.',
    priority: 'medium',
    status: 'open',
    tags: ['Finance', 'Operations'],
    affectedSystems: ['etl-scheduler', 'data-warehouse', 'finance-dashboards'],
    assignee: 'D. Singh',
    team: 'Finance Eng',
    createdAt: '2026-03-25T06:30:00Z',
    updatedAt: '2026-03-25T06:30:00Z',
    timeline: [
      { time: '06:30', actor: 'Scheduler', message: 'ETL job exceeded max duration — marked stalled.' },
    ],
  },
  {
    id: 'SIT-009',
    title: 'SSL certificate expiry in 14 days — api.corp.internal',
    description:
      'Internal API certificate managed outside the auto-renewal pipeline will expire on April 8. Manual renewal required.',
    priority: 'medium',
    status: 'open',
    tags: ['Security', 'Compliance', 'Infrastructure'],
    affectedSystems: ['api.corp.internal'],
    assignee: 'L. Torres',
    team: 'Engineering',
    createdAt: '2026-03-25T00:01:00Z',
    updatedAt: '2026-03-25T00:01:00Z',
    timeline: [
      { time: '00:01', actor: 'Cert scanner', message: 'Certificate expiry threshold crossed — 14 days remaining.' },
    ],
  },
  {
    id: 'SIT-010',
    title: 'Log4j-variant vulnerability in shipping service',
    description:
      'Dependency audit flagged a transitive dependency on a log4j-variant version with a known RCE vector. Service is not internet-facing but remediation is tracked.',
    priority: 'low',
    status: 'open',
    tags: ['Tech', 'Security'],
    affectedSystems: ['shipping-service'],
    assignee: 'K. Müller',
    team: 'Engineering',
    createdAt: '2026-03-25T10:00:00Z',
    updatedAt: '2026-03-25T10:00:00Z',
    timeline: [
      { time: '10:00', actor: 'Dependency scanner', message: 'CVE-2026-XXXX flagged in shipping-service/pom.xml.' },
    ],
  },
];
