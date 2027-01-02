# School MIS Pro

**School MIS Pro** is an offline-first School Management Information System designed for schools using Kenya's Competency-Based Curriculum (CBC).

It brings essential school administration workflows—including learner records, staff, attendance, assessments, fees and reporting—into one application for web, desktop and Android environments.

## Product capabilities

- Learner enrolment, profiles and school records
- Staff directory and class-teacher assignments
- CBC assessment and achievement-level recording
- Learner and staff attendance
- Fee and payment records
- Report cards and class summaries
- School-Based Assessment (SBA) tools and analytics
- Role-based access for school and platform users
- Student portal for approved self-service access
- Optional cloud synchronisation and subscription services

Feature availability may depend on the deployment model, user role and subscription.

## Supported platforms

| Platform | Delivery |
| --- | --- |
| Web | Progressive web application |
| Windows | Electron desktop installer |
| Linux | Electron AppImage and Debian package |
| Android | Capacitor application |

The web, desktop and Android editions share the same application interface and core workflows.

## Getting started

For the public product overview and current desktop downloads, visit the [School MIS Pro product page](https://schoolmis-pro.pages.dev/schools/).

For local development, install the dependencies from the repository root and use the scripts defined in `package.json`. Technical deployment and operational procedures are documented under `docs/`, `server/` and `electron/`.

## Documentation

| Area | Document |
| --- | --- |
| Product overview and downloads | [School MIS Pro product page](https://schoolmis-pro.pages.dev/schools/) |
| Search visibility operations | [SEO and AEO operations](docs/SEO-AEO-OPERATIONS.md) |
| Web hosting | [Cloudflare Pages deployment](docs/deployment/cloudflare-pages.md) |
| Desktop packaging | [Electron packaging](electron/README.md) |
| Android project | [Android project notes](android/README.md) |
| Backend and API operations | [Server documentation](server/README.md) |
| Production database changes | [Production migration procedure](server/db/PRODUCTION_MIGRATION.md) |
| Brand assets | [Icon and artwork guide](www/icons/README.md) |

## Deployment models

Schools may use the offline-capable application locally. Organisations that require central authentication, multi-school administration or cloud synchronisation can configure the optional PostgreSQL backend and supported hosting services.

Cloud deployment requires appropriate environment configuration, access controls, backups and operational monitoring. Refer to the technical documentation before configuring a production environment.

## Privacy, terms and support

Public product information and legal notices are available within the application under `www/legal/`. For enquiries, visit [Almark Tech Solutions](https://almarktechsolutions.co.ke).

Privacy and Terms documents must be reviewed and approved against the actual service, business details and applicable Kenyan law before publication or material revision.

## Ownership

School MIS Pro is developed by Almark Tech Solutions. The software is proprietary unless a separate written licence agreement states otherwise.
