import { describe, expect, it } from "vitest";
import {
  getPath,
  labelsFromMatch,
  listPath,
  matchSubjectId,
  matchesConfiguredFilters,
  matchesFilters,
  nativeStatus,
  parseCpeName,
  parseMatchSubjectId,
  priorityFromMatch,
  rangeType,
  searchUrl,
  statusFromMatch,
  subjectFromMatch,
  toIso,
} from "./index";

const config = {
  apiUrl: "https://services.nvd.nist.gov/rest/json/cpematch/2.0",
  searchUrl: "https://nvd.nist.gov/products/cpe/search/results",
  matchString: "cpe:2.3:a:openssl:openssl:*:*:*:*:*:*:*:*",
  limit: 5,
};

const match = {
  matchCriteriaId: "696376CD-ED8A-4086-AD60-C0D5F6999F80",
  criteria: "cpe:2.3:a:openssl:openssl:*:*:*:*:*:*:*:*",
  versionEndIncluding: "0.9.8t",
  lastModified: "2019-06-17T09:16:33.960",
  cpeLastModified: "2022-02-02T13:51:58.427",
  created: "2019-06-17T09:16:33.960",
  status: "Active",
  matches: [
    {
      cpeName: "cpe:2.3:a:openssl:openssl:-:*:*:*:*:*:*:*",
      cpeNameId: "FEE7DC6B-6311-4D2D-BDEA-F1D2194E31A0",
    },
  ],
};

describe("NVD CPE Match helpers", () => {
  it("builds API paths and subject ids", () => {
    expect(listPath(config)).toBe("?matchStringSearch=cpe%3A2.3%3Aa%3Aopenssl%3Aopenssl%3A*%3A*%3A*%3A*%3A*%3A*%3A*%3A*&resultsPerPage=5");
    expect(getPath("696376cd-ed8a-4086-ad60-c0d5f6999f80")).toBe("?matchCriteriaId=696376CD-ED8A-4086-AD60-C0D5F6999F80");
    expect(matchSubjectId(match)).toBe("nvd.cpe-match:696376CD-ED8A-4086-AD60-C0D5F6999F80");
    expect(parseMatchSubjectId("nvd.cpe-match:696376cd-ed8a-4086-ad60-c0d5f6999f80")).toBe("696376CD-ED8A-4086-AD60-C0D5F6999F80");
  });

  it("parses CPE 2.3 criteria", () => {
    expect(parseCpeName(match.criteria)).toMatchObject({
      part: "a",
      vendor: "openssl",
      product: "openssl",
      version: "*",
    });
  });

  it("maps match criteria to subjects", () => {
    const subject = subjectFromMatch(config, match);
    expect(subject.id).toBe("nvd.cpe-match:696376CD-ED8A-4086-AD60-C0D5F6999F80");
    expect(subject.kind).toBe("nvd.cpe-match");
    expect(subject.status).toBe("ready");
    expect(subject.native_status).toBe("Active");
    expect(subject.assignee).toBe("openssl");
    expect(subject.custom?.vendor).toBe("openssl");
    expect(subject.custom?.product).toBe("openssl");
    expect(subject.custom?.range_type).toBe("range");
    expect(subject.custom?.matches_count).toBe(1);
  });

  it("extracts labels, URLs, status, priority, and range type", () => {
    expect(nativeStatus(match)).toBe("Active");
    expect(rangeType(match)).toBe("range");
    expect(statusFromMatch(match)).toBe("ready");
    expect(priorityFromMatch(match)).toBe(2);
    expect(labelsFromMatch(match)).toEqual(["nvd", "cpe-match", "Active", "range", "part:application", "vendor:openssl", "product:openssl"]);
    expect(searchUrl(config, match)).toContain("keyword=cpe%3A2.3%3Aa%3Aopenssl%3Aopenssl%3A*");
  });

  it("handles inactive match criteria", () => {
    const inactive = { ...match, status: "Inactive", versionEndIncluding: undefined };
    expect(nativeStatus(inactive)).toBe("Inactive");
    expect(rangeType(inactive)).toBe("wildcard");
    expect(statusFromMatch(inactive)).toBe("cancelled");
    expect(priorityFromMatch(inactive)).toBe(1);
  });

  it("filters by query and list params", () => {
    expect(matchesConfiguredFilters(config, match)).toBe(true);
    expect(matchesConfiguredFilters({ ...config, query: "openssl" }, match)).toBe(true);
    expect(matchesConfiguredFilters({ ...config, query: "postgres" }, match)).toBe(false);
    expect(matchesFilters(config, match, { status: ["ready"] })).toBe(true);
    expect(matchesFilters(config, match, { labels_all: ["vendor:openssl", "product:openssl"] })).toBe(true);
  });

  it("normalizes timestamps", () => {
    expect(toIso("2019-06-17T09:16:33.960")).toBe("2019-06-17T09:16:33.960Z");
    expect(toIso(undefined)).toBeUndefined();
  });
});
