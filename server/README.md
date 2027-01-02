# School MIS Pro — Optional API

This directory contains the optional cloud API for School MIS Pro. The core application is designed for offline-first operation; cloud services are used when enabled by a school deployment.

The API is implemented with Node.js and Express and integrates with PostgreSQL. The current source, migrations and automated tests are maintained in this repository.

## Local development

Install the dependencies in this directory and configure a local test database using the environment template. Never use production credentials or production school data in local development.

## Tests

Run the server test suite against a disposable PostgreSQL database:

```sh
npm test
```

## Operational documentation

Detailed architecture, endpoint contracts, production migration procedures, access-control guidance, backup/recovery runbooks and restricted security procedures are maintained separately for authorised personnel. Do not place production credentials, personal data or private keys in this repository.

For release-specific operational instructions, use the approved internal documentation repository and verify all procedures against the deployed commit.
