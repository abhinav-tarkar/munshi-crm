# Security policy

## Report a problem

Please don't open a public issue. Use [Report a vulnerability](https://github.com/abhinav-tarkar/munshi-crm/security/advisories/new) instead.
Include the steps to repeat it and what an attacker could do. This is a one-person project, so expect a first reply
within about a week.

Test only on your own copy, and don't access other people's data.

## Supported version

Only the latest code on `main` gets fixes.

## How it is protected

See [docs/SECURITY.md](docs/SECURITY.md) for the design. In short:

- There is no built-in encryption key. The CRM creates a random one, and refuses to start with a short, empty or
  placeholder `APP_SECRET`.
- Demo accounts get a random password each time you run `npm run seed`. Don't seed a live system.
- Docker publishes the port to your own machine only, until you change `CRM_BIND`.
- Every push is scanned for leaked secrets, over the full Git history.
