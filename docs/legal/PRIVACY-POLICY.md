**Internal review draft — not approved for publication.** Confirm the service data flows, processor relationships, security controls, retention schedule, privacy contact and statutory requirements before publishing this notice.

# Privacy Policy

**School MIS Pro** is developed and provided by **Almark Tech Solutions**
([https://almarktechsolutions.co.ke](https://almarktechsolutions.co.ke)).
This policy describes the information School MIS Pro processes, the purposes for which it is used, and the responsibilities of the parties involved.

**Last updated:** [DATE THIS POLICY IS PUBLISHED]

## 1. Who controls this data

School MIS Pro is offline-first by design: student records, marks,
attendance, and payment data are stored locally on the device or server
your school controls, and never leave it unless your school explicitly
enables cloud sync (Settings → Cloud Sync Provider).

- **Your school is the Data Controller** for all student, staff, and
  financial data entered into the system — your school decides what data
  is collected and why, consistent with the Kenya Data Protection Act,
  2019 ("the Act").
- **Almark Tech Solutions is a Data Processor** for the Service itself,
  and for cloud sync when your school enables it. Which entity actually
  operates the cloud infrastructure your school's data reaches depends on
  how cloud sync is set up:
  - **Almark-hosted cloud sync (the standard SaaS option):** Almark Tech
    Solutions operates a single, shared, multi-tenant PostgreSQL database
    that many customer schools' cloud-synced data lives in side by side —
    this is the intended architecture, not a workaround: it's how the
    Service scales to serve many schools. **Almark Tech Solutions is the
    Data Processor for this infrastructure.** Tenant isolation between
    schools is enforced by the database itself, not only application
    code — PostgreSQL Row-Level Security policies mean a query made on
    behalf of one school can never return another school's rows, even
    though the data resides in the same physical database.
  - **Self-hosted PostgreSQL backend:** if your school (or your own IT
    provider) deploys and runs its own separate instance of the optional
    backend (`server/`) instead of using Almark Tech Solutions' hosted
    service, your school (or whoever operates that instance) is the Data
    Processor for that infrastructure instead — Almark Tech Solutions has
    no access to a self-hosted instance we don't operate.
  - Either way, **offline mode (the default) means nothing leaves your
    device at all** — cloud sync of any kind is opt-in.

## 2. What data the system handles

- **Student records:** name, admission number, gender, grade/class,
  guardian contact, pathway/electives (Senior School)
- **Academic records:** marks, grades, attendance
- **Staff records:** name, email, role, subjects taught, clock-in/out
  times and (only if your school enables geofencing) location
  coordinates at the moment of clocking in/out
- **Financial records:** fee payments — amounts and references are
  encrypted at rest (AES-256-GCM, keyed per school)
- **Account credentials:** email and a salted, hashed password (PBKDF2)
  — School MIS Pro never stores plain-text passwords, and support staff
  cannot look up a user's password
- **Audit logs:** a record of who did what and when, for accountability
  and dispute resolution

## 3. Children's data

Most students using School MIS Pro are minors. Their data is entered and
controlled by their school, under whatever legal basis (parental
consent, legitimate educational interest, or statutory obligation) your
school relies on under the Act and Ministry of Education requirements.
Almark Tech Solutions does not independently collect data from students
and has no direct relationship with them — our relationship is with the
school as our customer.

## 4. How data is protected

The service uses the following security measures:

- Financial data (payment amounts and references) is encrypted at rest,
  keyed separately per school
- Passwords are hashed with PBKDF2 (100,000 iterations), never stored
  in plain text
- Login attempts are rate-limited with escalating lockouts
- If your school uses the optional cloud backend, PostgreSQL Row-Level
  Security enforces that one school's data is never returned in a query
  made on behalf of another school — enforced by the database itself,
  not only the application
- High-risk actions (deleting a payment record, deactivating a school)
  require re-entering your password, even mid-session
- Every significant action is written to an audit log

No software can guarantee absolute security. In offline deployments, access controls operate on the device on which the application is installed. Schools should therefore protect devices, restrict access to authorised users and maintain appropriate backups. Cloud deployments add server-side access controls and tenant protections.

## 5. Where data is stored

- **Offline mode (default):** entirely on your device — nothing is
  transmitted anywhere
- **Optional cloud sync:** if enabled, data is transmitted to whichever
  provider your school configures — Almark Tech Solutions' shared
  multi-tenant PostgreSQL service, a self-hosted PostgreSQL instance your
  school operates, or Firebase — over an encrypted connection

Regardless of which applies, Almark Tech Solutions does not use, sell,
or repurpose school data for anything beyond providing and supporting
the Service. Data belonging to a school on Almark Tech Solutions'
hosted service is never visible to, or accessible by, any other school —
enforced by the database itself, not only by application code.

## 6. Your rights

Under the Act, individuals whose data is processed (parents/guardians on
behalf of students, staff members) have the right to:

- Request access to their personal data
- Request correction of inaccurate data
- Request deletion, subject to your school's own record-keeping
  obligations
- Object to processing
- Lodge a complaint with the Office of the Data Protection Commissioner

These requests should go to **your school** first, as the Data
Controller — Almark Tech Solutions supports schools in fulfilling these
requests but does not hold data independently of the school's own
instance.

## 7. Contact

**Almark Tech Solutions**
Website: [https://almarktechsolutions.co.ke](https://almarktechsolutions.co.ke)
Email: [almarktechs@gmail.com]
Phone: [+254716227616]
Address: [P.O Box Private Bag, Meru]
Data Protection contact: [dataofficer@almarktechsolutions.co.ke]

## 8. Changes to this policy

We'll update the "Last updated" date above when this policy changes, and
notify customers of material changes through the app or by email.
