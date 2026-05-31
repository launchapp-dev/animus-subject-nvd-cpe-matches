import { definePlugin, PluginKind, type Subject, type SubjectBackend, type SubjectListParams, type SubjectStatus } from "@launchapp-dev/animus-plugin-sdk";

const NAME = "animus-subject-nvd-cpe-matches";
const VERSION = "0.1.0";
const SUBJECT_KIND = "nvd.cpe-match";
const DEFAULT_API_URL = "https://services.nvd.nist.gov/rest/json/cpematch/2.0";
const DEFAULT_SEARCH_URL = "https://nvd.nist.gov/products/cpe/search/results";

interface Config {
  apiUrl: string;
  searchUrl: string;
  matchString: string;
  apiKey?: string;
  query?: string;
  limit: number;
}

interface NvdCpeMatchName {
  cpeName?: string;
  cpeNameId?: string;
}

interface NvdCpeMatchString {
  matchCriteriaId?: string;
  criteria?: string;
  versionStartIncluding?: string;
  versionStartExcluding?: string;
  versionEndIncluding?: string;
  versionEndExcluding?: string;
  lastModified?: string;
  cpeLastModified?: string;
  created?: string;
  status?: string;
  matches?: NvdCpeMatchName[];
}

interface NvdCpeMatchWrapper {
  matchString: NvdCpeMatchString;
}

interface NvdCpeMatchResponse {
  resultsPerPage?: number;
  startIndex?: number;
  totalResults?: number;
  format?: string;
  version?: string;
  timestamp?: string;
  matchStrings?: NvdCpeMatchWrapper[];
}

interface ParsedCpeName {
  part?: string;
  vendor?: string;
  product?: string;
  version?: string;
  update?: string;
  edition?: string;
  language?: string;
  swEdition?: string;
  targetSw?: string;
  targetHw?: string;
  other?: string;
}

function optionalEnv(name: string): string | undefined {
  const raw = process.env[name]?.trim();
  return raw === "" ? undefined : raw;
}

function normalizeBaseUrl(raw: string | undefined, fallback: string): string {
  return (raw ?? fallback).replace(/\/+$/, "");
}

function readPositiveInt(raw: string | undefined, fallback: number, max: number): number {
  if (!raw) return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value < 1) return fallback;
  return Math.min(value, max);
}

function readRequiredMatchString(raw: string | undefined): string {
  const matchString = raw?.trim();
  if (!matchString) throw new Error("NVD_CPE_MATCH_STRING is required");
  return matchString;
}

function readConfig(): Config {
  return {
    apiUrl: normalizeBaseUrl(optionalEnv("NVD_CPE_MATCH_API_URL"), DEFAULT_API_URL),
    searchUrl: normalizeBaseUrl(optionalEnv("NVD_CPE_MATCH_SEARCH_URL"), DEFAULT_SEARCH_URL),
    matchString: readRequiredMatchString(optionalEnv("NVD_CPE_MATCH_STRING")),
    apiKey: optionalEnv("NVD_CPE_MATCH_API_KEY"),
    query: optionalEnv("NVD_CPE_MATCH_QUERY"),
    limit: readPositiveInt(optionalEnv("NVD_CPE_MATCH_LIMIT"), 20, 500),
  };
}

function listPath(config: Pick<Config, "matchString" | "limit">): string {
  const params = new URLSearchParams({
    matchStringSearch: config.matchString,
    resultsPerPage: String(Math.min(config.limit, 500)),
  });
  return `?${params.toString()}`;
}

function getPath(matchCriteriaId: string): string {
  const params = new URLSearchParams({ matchCriteriaId: matchCriteriaId.trim().toUpperCase() });
  return `?${params.toString()}`;
}

function matchSubjectId(match: NvdCpeMatchString): string {
  const matchCriteriaId = match.matchCriteriaId?.trim().toUpperCase();
  if (!matchCriteriaId) throw new Error("NVD CPE match string is missing matchCriteriaId");
  return `${SUBJECT_KIND}:${matchCriteriaId}`;
}

function parseMatchSubjectId(id: string): string {
  if (!id.startsWith(`${SUBJECT_KIND}:`)) {
    if (id.trim()) return id.trim().toUpperCase();
    throw new Error(`expected id '${SUBJECT_KIND}:<match-criteria-id>', got '${id}'`);
  }
  const matchCriteriaId = id.slice(`${SUBJECT_KIND}:`.length).trim().toUpperCase();
  if (!matchCriteriaId) throw new Error(`expected id '${SUBJECT_KIND}:<match-criteria-id>', got '${id}'`);
  return matchCriteriaId;
}

function toIso(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const normalized = /(?:Z|[+-]\d{2}:?\d{2})$/.test(value) ? value : `${value}Z`;
  const millis = Date.parse(normalized);
  return Number.isFinite(millis) ? new Date(millis).toISOString() : undefined;
}

function parseCpeName(cpeName: string | undefined): ParsedCpeName {
  if (!cpeName?.startsWith("cpe:2.3:")) return {};
  const parts = cpeName.split(":");
  return {
    part: parts[2],
    vendor: parts[3],
    product: parts[4],
    version: parts[5],
    update: parts[6],
    edition: parts[7],
    language: parts[8],
    swEdition: parts[9],
    targetSw: parts[10],
    targetHw: parts[11],
    other: parts[12],
  };
}

function normalizeCpeComponent(value: string | undefined): string | undefined {
  if (!value || value === "*" || value === "-") return undefined;
  return value;
}

function partLabel(part: string | undefined): string {
  if (part === "a") return "application";
  if (part === "o") return "operating-system";
  if (part === "h") return "hardware";
  return part ?? "unknown";
}

function nativeStatus(match: NvdCpeMatchString): string {
  return match.status ?? "unknown";
}

function isActive(match: NvdCpeMatchString): boolean {
  return nativeStatus(match).toLowerCase() === "active";
}

function rangeType(match: NvdCpeMatchString): string {
  if (match.versionStartIncluding || match.versionStartExcluding || match.versionEndIncluding || match.versionEndExcluding) return "range";
  const version = parseCpeName(match.criteria).version;
  return version === "*" ? "wildcard" : "exact";
}

function statusFromMatch(match: NvdCpeMatchString): SubjectStatus {
  return isActive(match) ? "ready" : "cancelled";
}

function priorityFromMatch(match: NvdCpeMatchString): number {
  if (!isActive(match)) return 1;
  return rangeType(match) === "range" ? 2 : 3;
}

function labelsFromMatch(match: NvdCpeMatchString): string[] {
  const parsed = parseCpeName(match.criteria);
  const labels = new Set<string>(["nvd", "cpe-match", nativeStatus(match), rangeType(match), `part:${partLabel(parsed.part)}`]);
  const vendor = normalizeCpeComponent(parsed.vendor);
  const product = normalizeCpeComponent(parsed.product);
  const version = normalizeCpeComponent(parsed.version);
  if (vendor) labels.add(`vendor:${vendor}`);
  if (product) labels.add(`product:${product}`);
  if (version) labels.add(`version:${version}`);
  return [...labels];
}

function titleFromMatch(match: NvdCpeMatchString): string {
  const parsed = parseCpeName(match.criteria);
  const vendor = normalizeCpeComponent(parsed.vendor) ?? "unknown-vendor";
  const product = normalizeCpeComponent(parsed.product) ?? "unknown-product";
  const version = normalizeCpeComponent(parsed.version) ?? rangeType(match);
  return `${vendor} ${product} ${version}`;
}

function searchUrl(config: Config, match: NvdCpeMatchString): string {
  const params = new URLSearchParams({
    keyword: match.criteria ?? config.matchString,
    namingFormat: "2.3",
    orderBy: "CPEURI",
    status: "FINAL,DEPRECATED",
  });
  return `${config.searchUrl}?${params.toString()}`;
}

function subjectFromMatch(config: Config, match: NvdCpeMatchString, fetchedAt = new Date().toISOString()): Subject {
  const parsed = parseCpeName(match.criteria);
  const timestamp = toIso(match.lastModified) ?? toIso(match.cpeLastModified) ?? toIso(match.created) ?? fetchedAt;
  const title = titleFromMatch(match);
  return {
    id: matchSubjectId(match),
    kind: SUBJECT_KIND,
    title: `NVD CPE match ${title}`,
    description: `NVD CPE Match Criteria entry for ${match.criteria ?? title}.`,
    status: statusFromMatch(match),
    created_at: toIso(match.created) ?? timestamp,
    updated_at: timestamp,
    labels: labelsFromMatch(match),
    assignee: normalizeCpeComponent(parsed.vendor),
    url: searchUrl(config, match),
    native_status: nativeStatus(match),
    priority: priorityFromMatch(match),
    custom: {
      match_criteria_id: match.matchCriteriaId,
      criteria: match.criteria,
      status: match.status,
      range_type: rangeType(match),
      created: match.created,
      last_modified: match.lastModified,
      cpe_last_modified: match.cpeLastModified,
      version_start_including: match.versionStartIncluding,
      version_start_excluding: match.versionStartExcluding,
      version_end_including: match.versionEndIncluding,
      version_end_excluding: match.versionEndExcluding,
      part: partLabel(parsed.part),
      vendor: normalizeCpeComponent(parsed.vendor),
      product: normalizeCpeComponent(parsed.product),
      version: normalizeCpeComponent(parsed.version),
      update: normalizeCpeComponent(parsed.update),
      edition: normalizeCpeComponent(parsed.edition),
      language: normalizeCpeComponent(parsed.language),
      sw_edition: normalizeCpeComponent(parsed.swEdition),
      target_sw: normalizeCpeComponent(parsed.targetSw),
      target_hw: normalizeCpeComponent(parsed.targetHw),
      other: normalizeCpeComponent(parsed.other),
      matches_count: match.matches?.length ?? 0,
      matches: match.matches,
      api_url: `${config.apiUrl}${getPath(match.matchCriteriaId ?? "")}`,
      search_url: searchUrl(config, match),
      raw: match,
    },
  };
}

function matchesConfiguredFilters(config: Config, match: NvdCpeMatchString): boolean {
  if (!config.query) return true;
  const parsed = parseCpeName(match.criteria);
  const needle = config.query.toLowerCase();
  const haystack = [
    match.matchCriteriaId,
    match.criteria,
    match.status,
    rangeType(match),
    parsed.part,
    parsed.vendor,
    parsed.product,
    parsed.version,
    match.versionStartIncluding,
    match.versionStartExcluding,
    match.versionEndIncluding,
    match.versionEndExcluding,
    ...(match.matches ?? []).map((candidate) => `${candidate.cpeNameId ?? ""} ${candidate.cpeName ?? ""}`),
  ].join(" ").toLowerCase();
  return haystack.includes(needle);
}

function matchesFilters(config: Config, match: NvdCpeMatchString, params: SubjectListParams): boolean {
  if (!matchesConfiguredFilters(config, match)) return false;
  const subject = subjectFromMatch(config, match);
  if (params.status && params.status.length > 0 && !params.status.includes(subject.status)) return false;
  if (params.assignee && params.assignee.length > 0 && (!subject.assignee || !params.assignee.includes(subject.assignee))) return false;
  const labels = new Set(subject.labels ?? []);
  if (params.labels_all && !params.labels_all.every((label) => labels.has(label))) return false;
  if (params.labels_any && params.labels_any.length > 0 && !params.labels_any.some((label) => labels.has(label))) return false;
  if (params.updated_since && new Date(subject.updated_at) < new Date(params.updated_since)) return false;
  return true;
}

class NvdCpeMatchesClient {
  constructor(private readonly config: Config) {}

  async requestJson<T>(path: string): Promise<T> {
    const headers: Record<string, string> = {
      Accept: "application/json",
      "User-Agent": `${NAME}/${VERSION} (https://github.com/launchapp-dev/${NAME})`,
    };
    if (this.config.apiKey) headers.apiKey = this.config.apiKey;
    const response = await fetch(`${this.config.apiUrl}${path}`, { headers });
    const text = await response.text();
    if (!response.ok) throw new Error(`NVD CPE Match API ${response.status} ${response.statusText}: ${text.slice(0, 500)}`);
    return JSON.parse(text) as T;
  }

  async list(): Promise<NvdCpeMatchString[]> {
    const response = await this.requestJson<NvdCpeMatchResponse>(listPath(this.config));
    return (response.matchStrings ?? []).map((wrapper) => wrapper.matchString);
  }

  async get(matchCriteriaId: string): Promise<NvdCpeMatchString> {
    const response = await this.requestJson<NvdCpeMatchResponse>(getPath(matchCriteriaId));
    const match = (response.matchStrings ?? []).find((candidate) => candidate.matchString.matchCriteriaId?.toUpperCase() === matchCriteriaId.toUpperCase());
    if (!match) throw new Error(`NVD CPE match criteria not found: ${matchCriteriaId}`);
    return match.matchString;
  }
}

function buildBackend(): SubjectBackend {
  let cached: { client: NvdCpeMatchesClient; config: Config } | null = null;
  const runtime = (): { client: NvdCpeMatchesClient; config: Config } => {
    if (!cached) {
      const config = readConfig();
      cached = { client: new NvdCpeMatchesClient(config), config };
    }
    return cached;
  };
  return {
    async list(params) {
      const { client, config } = runtime();
      const matches = await client.list();
      return {
        subjects: matches.filter((match) => matchesFilters(config, match, params)).slice(0, config.limit).map((match) => subjectFromMatch(config, match)),
        next_cursor: null,
        fetched_at: new Date().toISOString(),
      };
    },
    async get(params) {
      const { client, config } = runtime();
      return subjectFromMatch(config, await client.get(parseMatchSubjectId(params.id)));
    },
    schema() {
      return {
        kinds: [SUBJECT_KIND],
        status_values: ["ready", "cancelled"],
        supports_watch: false,
        supports_create: false,
        supports_pagination: false,
        native_status_values: ["Active", "Inactive", "unknown"],
        status_dispatch_hints: [
          { native_status: "Active", status: "ready" },
          { native_status: "Inactive", status: "cancelled" },
        ],
        custom_fields: ["match_criteria_id", "criteria", "status", "range_type", "created", "last_modified", "cpe_last_modified", "version_start_including", "version_start_excluding", "version_end_including", "version_end_excluding", "part", "vendor", "product", "version", "update", "edition", "language", "sw_edition", "target_sw", "target_hw", "other", "matches_count", "matches", "api_url", "search_url", "raw"],
      };
    },
    async health() {
      try {
        const { client } = runtime();
        await client.list();
        return { status: "healthy", uptime_ms: null, memory_usage_bytes: null, last_error: null };
      } catch (err) {
        return { status: "unhealthy", uptime_ms: null, memory_usage_bytes: null, last_error: String(err) };
      }
    },
  };
}

export { NvdCpeMatchesClient, getPath, labelsFromMatch, listPath, matchSubjectId, matchesConfiguredFilters, matchesFilters, nativeStatus, parseCpeName, parseMatchSubjectId, priorityFromMatch, rangeType, searchUrl, statusFromMatch, subjectFromMatch, toIso };

const plugin = definePlugin({
  kind: PluginKind.SubjectBackend,
  name: NAME,
  version: VERSION,
  description: "NVD CPE Match Criteria subject backend plugin for Animus",
  subject_kinds: [SUBJECT_KIND],
  env_required: [
    { name: "NVD_CPE_MATCH_STRING", description: "CPE 2.3 match string used to query the NVD CPE Match API, for example cpe:2.3:a:openssl:openssl:*:*:*:*:*:*:*:*.", required: true },
    { name: "NVD_CPE_MATCH_API_URL", description: `Optional NVD CPE Match API URL. Defaults to ${DEFAULT_API_URL}.`, required: false },
    { name: "NVD_CPE_MATCH_SEARCH_URL", description: `Optional NVD CPE search URL base. Defaults to ${DEFAULT_SEARCH_URL}.`, required: false },
    { name: "NVD_CPE_MATCH_API_KEY", description: "Optional NVD API key for higher rate limits.", required: false },
    { name: "NVD_CPE_MATCH_QUERY", description: "Optional local text query applied to list calls.", required: false },
    { name: "NVD_CPE_MATCH_LIMIT", description: "Optional list page size from 1 to 500. Defaults to 20.", required: false },
  ],
  impl: buildBackend(),
});

function isDirectRun(): boolean {
  const entry = process.argv[1] ?? "";
  return entry.endsWith("index.cjs") || entry.endsWith("index.js") || entry.endsWith(NAME);
}

if (isDirectRun()) {
  plugin.run().catch((err) => {
    process.stderr.write(`[${NAME}] fatal: ${String(err)}\n`);
    process.exit(1);
  });
}
