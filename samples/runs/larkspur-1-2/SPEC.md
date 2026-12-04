# SPEC: Larkspur Home Goods

Calls 1, 2 (latest 2026-12-09). Participants: Dana Ruiz (Director of IT, customer), Sam Okafor (Ops Manager, customer), Priya Nair (Finance Lead, customer), Alex Rivera (Solutions Engineer, vendor)

> The transcript is evidence. This spec is the contract. Build from this file.

## Summary

Larkspur's Shopify storefront and NetSuite inventory sync only once a night by CSV, so they oversell during the day (about 400 oversold orders last December) and Ops keys Shopify orders into NetSuite by hand. Phase one must show NetSuite inventory, totaled across three warehouses, in Shopify within five minutes and create every Shopify order as a NetSuite sales order within ten minutes; success means fewer than 20 oversold orders during the spring sale, and wholesale EDI orders are deferred to phase two. Go-live is February 15, two weeks before the March 1 spring sale, within a CFO-approved year-one budget of up to $60,000.

## Requirements

### R-SLA-1 · Must · non-functional · agreed

When an inventory quantity changes in NetSuite, the system shall reflect the new quantity in Shopify within 5 minutes.

Acceptance criteria:
- [ ] Given an inventory quantity change saved in NetSuite, when 5 minutes have elapsed, then the available quantity for that item in Shopify equals the NetSuite total across all three warehouses.
- [ ] Given the nightly CSV export is disabled, when inventory changes are made in NetSuite during the day, then those changes still appear in Shopify within 5 minutes.

Source: call 1, Dana Ruiz at 00:00:57: "Inventory changes in NetSuite should show up in Shopify within five minutes."

### R-SYS-1 · Must · functional · agreed

When a new order is placed in Shopify, the system shall automatically create a corresponding sales order in NetSuite.

Acceptance criteria:
- [ ] Given a new order placed in Shopify, then a corresponding sales order exists in NetSuite without anyone on the Ops team keying it in by hand.
- [ ] Given N orders placed in Shopify in a test window, then exactly N matching sales orders exist in NetSuite.

Source: call 1, Sam Okafor at 00:01:10: "every new Shopify order has to create a sales order in NetSuite automatically."

### R-VOL-1 · Must · non-functional · agreed

The system shall process a normal-day volume of about 2,500 Shopify orders per day.

Acceptance criteria:
- [ ] Given a day with 2,500 Shopify orders, then all 2,500 have corresponding NetSuite sales orders, each created within 10 minutes (R-SLA-2), and the 5-minute inventory target in R-SLA-1 is still met.

Source: call 2, Sam Okafor at 00:00:47: "Shopify alone is about two thousand five hundred orders on a normal day."

### R-VOL-2 · Must · non-functional · agreed

The system shall process a peak-day volume of about 8,000 Shopify orders per day.

Acceptance criteria:
- [ ] Given a load test of 8,000 Shopify orders in one day, then all 8,000 have corresponding NetSuite sales orders and the 5-minute inventory target in R-SLA-1 is still met.

Source: call 1, Dana Ruiz at 00:01:31: "Peak days are more like eight thousand, Black Friday was close to that."

### R-SYS-2 · Could · functional · agreed

When ShipStation records a tracking number for a shipment, the system shall send the tracking number to the matching Shopify order so the customer receives the shipping email.

Acceptance criteria:
- [ ] Given a shipment with a tracking number in ShipStation, then the matching Shopify order shows that tracking number and Shopify sends the customer the shipping email.

Source: call 1, Dana Ruiz at 00:01:57: "Tracking numbers need to flow back to Shopify so customers get the shipping email."

### R-SEC-1 · Must · non-functional · agreed

The system shall authenticate to NetSuite using token-based authentication and shall not use shared passwords.

Acceptance criteria:
- [ ] Given the deployed integration configuration, then the NetSuite connection uses token-based authentication and no shared password credential for NetSuite is present.

Source: call 1, Dana Ruiz at 00:02:27: "We'd want the same, no shared passwords."

### R-CMP-1 · Must · non-functional · agreed

The system shall pass customer addresses through only in transit and shall not write them to disk or logs anywhere outside NetSuite and Shopify.

Acceptance criteria:
- [ ] Given orders have been processed, when the integration's disks, databases, queues, retry stores, caches and logs are inspected, then no customer address data is found outside NetSuite and Shopify.
- [ ] Given a Shopify order with a shipping address, then the corresponding NetSuite sales order contains that address, carried by the integration in transit only.

Source: call 2, Dana Ruiz at 00:01:36: "addresses can pass through in transit, but nothing can be written to disk or logs outside NetSuite and Shopify."

### R-ERR-1 · Must · functional · agreed

When a Shopify order still fails to create as a sales order in NetSuite after the retries, the system shall send a Slack message to the ops-alerts channel instead of email.

Acceptance criteria:
- [ ] Given a Shopify order whose NetSuite sales order creation fails after 3 retries, then a Slack message identifying the failed order is posted to the ops-alerts channel.
- [ ] Given a failed order, then no email notification is used as the alert channel.

Source: call 2, Sam Okafor at 00:01:16: "send a Slack message to the ops-alerts channel, not email."

### R-RPT-1 · Won't · functional · agreed

The system shall not include a sync-health dashboard in phase one.

Acceptance criteria:
- [ ] Given the phase-one delivery, then no sync-health dashboard is built, and failures are surfaced through the Slack ops-alerts channel (R-ERR-1).

Source: call 2, Dana Ruiz at 00:02:17: "The Slack alerts are enough for phase one."

### R-SYS-3 · Won't · functional · agreed

When an order is received by EDI from one of the two wholesale partners, the system shall create a corresponding sales order in NetSuite.

Acceptance criteria:
- [ ] Given the March go-live scope, then wholesale EDI order integration is not included.
- [ ] Given phase two, when an EDI order arrives from either of the two wholesale partners, then a corresponding sales order exists in NetSuite.

Source: call 2, Dana Ruiz at 00:00:39: "Wholesale EDI is phase two."

### R-DAT-1 · Must · functional · agreed

The system shall match items between Shopify and NetSuite on SKU.

Acceptance criteria:
- [ ] Given a product with SKU X in NetSuite, when its inventory syncs, then the Shopify product with the same SKU X is updated.
- [ ] Given a Shopify order line with SKU X, then the NetSuite sales order line references the NetSuite item with SKU X.

Source: call 2, Dana Ruiz at 00:00:58: "We match items on SKU."

### R-DAT-2 · Must · functional · agreed

When inventory is synced to Shopify, the system shall show the total quantity across all three NetSuite warehouses.

Acceptance criteria:
- [ ] Given an item with quantities in each of the three NetSuite warehouses, then the Shopify quantity for that item equals the sum of the three warehouse quantities.

Source: call 2, Dana Ruiz at 00:01:07: "Shopify should show the total across all three."

### R-ERR-2 · Must · functional · agreed

When creating a NetSuite sales order for a Shopify order fails, the system shall retry three times before alerting.

Acceptance criteria:
- [ ] Given a NetSuite sales order creation that fails, then the system makes exactly 3 retry attempts before posting a Slack alert.
- [ ] Given a failure that succeeds on the 2nd retry, then no Slack alert is posted and the sales order exists in NetSuite.

Source: call 2, Sam Okafor at 00:01:16: "Retry three times first."

### R-ERR-3 · Must · non-functional · agreed

When an order still fails after the retries, the system shall make the failure visible to the Ops team within 15 minutes.

Acceptance criteria:
- [ ] Given an order that fails all 3 retries, then a Slack message about it appears in the ops-alerts channel within 15 minutes.

Source: call 2, Sam Okafor at 00:01:27: "it has to be visible within fifteen minutes."

### R-OTH-1 · Must · non-functional · agreed

The system shall keep oversold orders to fewer than 20 during the spring sale.

Acceptance criteria:
- [ ] Given the spring sale starting March 1, when it ends, then the count of oversold orders during the sale is fewer than 20.

Source: call 2, Priya Nair at 00:01:58: "Success for us is fewer than twenty oversold orders during the spring sale."

### R-SLA-2 · Must · non-functional · agreed

When a new order is placed in Shopify, the system shall create the corresponding NetSuite sales order within 10 minutes.

Acceptance criteria:
- [ ] Given an order placed in Shopify, when 10 minutes have elapsed, then the corresponding sales order exists in NetSuite.

Source: call 2, Dana Ruiz at 00:02:07: "Orders should land in NetSuite within ten minutes too."

## Constraints

- **C-1** (timeline): Go-live is February 15, giving two weeks of buffer before the spring sale that starts March 1.  
  Source: Dana Ruiz at 00:01:48: "On the timeline, go-live is February fifteenth, so we have two weeks of buffer before the March first sale."
- **C-2** (organizational): Dana Ruiz gives technical sign-off; the CFO approves the spend.  
  Source: Dana Ruiz at 00:03:19: "I do the technical sign-off; the CFO approves the spend."
- **C-3** (technology): Online orders live in Shopify and inventory lives in NetSuite; the integration must work with these existing systems.  
  Source: Dana Ruiz at 00:00:26: "Our online orders land in Shopify, but inventory lives in NetSuite"
- **C-4** (compliance): Legal has mandated that customer addresses are not stored outside Larkspur's systems.  
  Source: Sam Okafor at 00:02:38: "Legal was very clear about that."
- **C-5** (budget): The CFO approved up to $60,000 for year one, covering software and services together.  
  Source: Priya Nair at 00:00:12: "The CFO approved up to sixty thousand dollars for year one, software and services together."

## Assumptions

- **A-1**: "February fifteenth" and "March first" refer to February 15 and March 1 of the year following the calls (2027). (risk if wrong: The go-live date and project plan would be wrong.)
- **A-3**: NetSuite is the source of truth for inventory, and the inventory sync runs one way, from NetSuite to Shopify. (risk if wrong: Bidirectional sync would need conflict resolution and add scope.)
- **A-4**: The ShipStation tracking sync (R-SYS-2) is not required for the March go-live, because Dana called it nice to have for phase one. (risk if wrong: Scope for the go-live deadline would grow.)
- **A-5**: The 15-minute visibility window in R-ERR-3 is measured from the first failed attempt, so all three retries must complete inside it. (risk if wrong: Retry timing could push alerts past the window Ops expects.)
- **A-6**: The total shown in Shopify is the sum of available (not on-hand) quantity across the three NetSuite warehouses. (risk if wrong: Shopify could show stock that is committed elsewhere and keep overselling.)

## Topic coverage

| Topic | Status | Requirements |
|---|---|---|
| systems | covered | R-SYS-1, R-SYS-2, R-SYS-3, R-SLA-1 |
| data | partial | R-DAT-1, R-DAT-2, R-SYS-1 |
| volume | partial | R-VOL-1, R-VOL-2 |
| latency_sla | partial | R-SLA-1, R-SLA-2, R-ERR-3 |
| auth_security | partial | R-SEC-1 |
| error_handling | covered | R-ERR-1, R-ERR-2, R-ERR-3 |
| compliance | covered | R-CMP-1 |
| budget | covered | - |
| timeline | covered | - |
| success_criteria | covered | R-OTH-1, R-SLA-1, R-SLA-2 |

## Conflicts to resolve

- Normal daily order volume was first given as about 2,000, then corrected to about 3,000 after the wholesale channel was added. (00:01:26 Sam Okafor; 00:01:40 Sam Okafor)
- Call 1 put normal volume at about 3,000 including the wholesale channel. Call 2 clarified that wholesale orders arrive by EDI, not through Shopify, and that Shopify alone is about 2,500 orders on a normal day. The final position (2,500) is used in R-VOL-1, and former assumption A-2 is removed. (00:01:40 Sam Okafor; 00:00:24 Dana Ruiz; 00:00:47 Sam Okafor)

## Open questions

- **Q-1** [data] Which order fields (customer, line items, taxes, shipping, discounts, payment) must be mapped from Shopify to the NetSuite sales order? _Why: SKU matching and warehouse totals are settled, but the order field mapping defines the core transformation._
- **Q-2** [volume] How many SKUs are there, and how many inventory changes happen in NetSuite per hour at peak? Is the 8,000-order peak Shopify-only, now that wholesale comes by EDI? _Why: Inventory update volume and an accurate Shopify peak drive the design and rate-limit handling needed for the 5- and 10-minute targets._
- **Q-3** [latency_sla] What uptime or availability is expected for the integration? _Why: Latency targets are defined, but there is no availability target for design and acceptance._
- **Q-4** [auth_security] How should the integration authenticate to Shopify and ShipStation, and where should credentials and tokens be stored? _Why: Only NetSuite authentication was specified._
- **Q-9** [systems] For phase two, what EDI document formats and transport do the two wholesale partners use, and what daily order volume do they send? _Why: These details are needed to scope and estimate the phase-two wholesale EDI integration (R-SYS-3)._
