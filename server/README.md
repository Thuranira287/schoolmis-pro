# School MIS Pro API

This directory contains the optional cloud API for School MIS Pro. The core application supports offline-first operation; cloud services are used when enabled by a school deployment.

The API uses Node.js, Express and PostgreSQL.

## Local development

Install the dependencies in this directory and use a disposable development or test database. Never use production credentials or production school data in local development.

## Tests

Run the server test suite against a disposable PostgreSQL database:

```sh
npm test
```

For product enquiries or support, use the [School MIS Pro contact page](https://schoolmis-pro.pages.dev/legal/contact.html).

Do not commit credentials, connection strings, private keys or personal information to source control.
