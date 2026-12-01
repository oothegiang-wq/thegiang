# thegiang — source package

## Included
- Visitor page with name + separate visitor password.
- Base price 50,000 VND.
- Coupon management in admin: create any code with 50% or 100% discount, enable/disable codes.
- Orders, manual payment report, admin approval/rejection.
- For paid orders, admin must verify money actually arrived before approval.
- For 0 VND orders (100% coupon), admin can approve directly.
- Link redemption is atomically limited to once per order.
- Uploaded background image is used on both pages when `public/background.jpeg` is present.

## Required private environment variables
Set `ADMIN_PASSWORD`, `VISITOR_PASSWORD`, `SESSION_SECRET`, `DOCUMENT_URL`, `NODE_ENV=production`, and `DB_PATH` on the hosting provider. Use separate strong passwords; do not put secrets in source code. Generate `SESSION_SECRET` with `openssl rand -hex 32`.

## Deploy
Requires Node.js 20+, persistent disk, and HTTPS:
1. Upload this source to a private Git repository or hosting provider.
2. Create a Node web service and set the environment variables.
3. Attach persistent storage and set `DB_PATH` to a file on that storage.
4. Deploy, then open `/` for customers and `/admin.html` for administration.
5. Test an order, coupon, payment report, approval, one-time redemption, and rejected order.

This package does not itself create a public website URL or connect a payment gateway. Customers can report payment, but the administrator must verify the bank transfer manually before approving. Add a real payment provider/webhook before enabling automated payment confirmation.

## Important limits
- The one-time rule limits link release by this app per order; it cannot stop a recipient copying or sharing the destination URL after it is revealed. For strict protection, the document host itself must enforce authenticated, expiring, revocable access.
- The name and visitor password do not prove a real-world identity. Avoid using a weak or reused password.
- Use only lawful materials and make sure you have permission to distribute the document.
