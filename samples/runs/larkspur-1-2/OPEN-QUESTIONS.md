Subject: Follow-up questions from our call (2026-12-09)

Thanks for the time on the call. To finish the spec, we need a few answers:

1. Is there an uptime/availability target for the integration?
2. How many inventory changes (and SKUs) occur per day and at peak hour?
3. Which fields must be mapped for Shopify orders to NetSuite sales orders (customer, lines, pricing, tax, shipping, payment) and for tracking numbers?
4. How should the integration authenticate to Shopify, ShipStation and Slack, and where must credentials be stored?
5. Does the ~8,000 peak-day figure count Shopify orders only, or did it include wholesale EDI orders?
6. Is the fifteen-minute visibility window measured from when the order was placed or from the final failed retry, and what interval should be used between the three retries?
7. For phase two, which EDI format/transaction sets and connection method do the two wholesale partners use?

We also heard two different answers on these points; which is right?

- Normal daily order volume was first stated as about 2,000 and then corrected to about 3,000 (after adding the wholesale channel). Superseded in call 2.
- Call 1 gave normal-day volume as ~3,000 including wholesale; call 2 clarified wholesale orders arrive by EDI, not Shopify, and Shopify alone is ~2,500/day. Final position: ~2,500 Shopify orders/day (R-VOL-1).
