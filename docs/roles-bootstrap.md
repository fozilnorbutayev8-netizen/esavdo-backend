# Initial administrator setup

The roles migration creates the `admin` role and gives it the
`users.roles.manage` permission. Public registration only assigns `buyer`; it
never assigns `admin`.

After applying migrations, an authorized database operator must promote one
already registered and phone-verified account exactly once. Replace the
placeholder with that account's verified phone number and run this statement
against the intended ESavdo database:

```sql
INSERT INTO "user_roles" ("user_id", "role_id")
SELECT users."id", roles."id"
FROM "users" AS users
CROSS JOIN "roles" AS roles
WHERE users."phone" = '<verified-admin-phone>'
  AND roles."key" = 'admin'
ON CONFLICT DO NOTHING;
```

Confirm that exactly one row was inserted or already exists for the intended
account. After this bootstrap, role assignments and removals should use the
admin-protected API. Never place a real phone number in this document or source
control.

Role-management endpoints:

- `POST /roles/users/:userId` with `{ "roleKey": "seller" }`
- `DELETE /roles/users/:userId/:roleKey`

Both require a valid JWT, the `admin` role, and the `users.roles.manage`
permission. Role and permission checks read current database assignments, so
removals take effect on the next request without waiting for a JWT to expire.
