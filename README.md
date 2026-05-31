# animus-subject-nvd-cpe-matches

NIST National Vulnerability Database CPE Match Criteria subject backend for
Animus.

## Install

```bash
animus plugin install launchapp-dev/animus-subject-nvd-cpe-matches --signature-policy strict
```

## Configuration

Required environment:

- `NVD_CPE_MATCH_STRING`

Optional environment:

- `NVD_CPE_MATCH_API_URL` defaults to `https://services.nvd.nist.gov/rest/json/cpematch/2.0`.
- `NVD_CPE_MATCH_SEARCH_URL` defaults to `https://nvd.nist.gov/products/cpe/search/results`.
- `NVD_CPE_MATCH_API_KEY` enables higher NVD API rate limits.
- `NVD_CPE_MATCH_QUERY` applies a local text query to list calls.
- `NVD_CPE_MATCH_LIMIT` caps list calls between 1 and 500 match criteria.

## Subject Kind

This plugin serves `nvd.cpe-match` subjects. Subject ids are shaped as:

```text
nvd.cpe-match:696376CD-ED8A-4086-AD60-C0D5F6999F80
```

The plugin fetches NVD CPE Match Criteria 2.0 records for a configured CPE 2.3
match string. Match criteria ID, criteria string, native status, created and
modified timestamps, parsed vendor/product/version fields, version range bounds,
matching CPE names, API URL, NVD search URL, and raw NVD metadata are preserved
in `custom`.
