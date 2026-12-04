# SPEC: Larkspur Home Goods

Calls 1, 2 (latest 2026-12-09). Participants: Dana Ruiz (Director of IT, customer), Sam Okafor (Ops Manager, customer), Priya Nair (Finance Lead, customer), Alex Rivera (Solutions Engineer, vendor)

> The transcript is evidence. This spec is the contract. Build from this file.

## Summary

Shopify (orders) and NetSuite (inventory) sync only once a night via CSV export, causing about 400 oversold orders last December and forcing the ops team to key in orders by hand. Larkspur wants NetSuite inventory totals in Shopify within five minutes, Shopify orders in NetSuite within ten minutes, and failed orders alerted in Slack, with fewer than twenty oversold orders during the spring sale. Go-live is February fifteenth, ahead of the March first spring sale, within a year-one budget of up to $60,000.

## Requirements

### R-SYS-1 · Must · functional · agreed

When an inventory quantity changes in NetSuite, the system shall update the corresponding inventory quantity in Shopify.

Acceptance criteria:
- [ ] Given an item's inventory quantity is changed and saved in NetSuite, when the sync completes, then Shopify shows the updated quantity for that item without any manual CSV export.

Source: call 1, Dana Ruiz at 00:00:57: "Inventory changes in NetSuite should show up in Shopify"

### R-SYS-2 · Must · functional · agreed

When a new order is created in Shopify, the system shall automatically create a corresponding sales order in NetSuite.

Acceptance criteria:
- [ ] Given a new order is placed in Shopify, then a corresponding sales order exists in NetSuite with no manual data entry by the ops team.

Source: call 1, Sam Okafor at 00:01:10: "every new Shopify order has to create a sales order in NetSuite automatically."

### R-SYS-3 · Could · functional · agreed

When a tracking number is recorded in ShipStation for a Shopify order, the system shall send the tracking number to that order in Shopify so that Shopify sends the customer the shipping email.

Acceptance criteria:
- [ ] Given a tracking number is recorded in ShipStation for a Shopify order, then the tracking number appears on the Shopify order and the customer receives the Shopify shipping email.

Source: call 1, Dana Ruiz at 00:01:57: "Tracking numbers need to flow back to Shopify so customers get the shipping email."

### R-SYS-4 · Won't · functional · agreed

When a wholesale order is received by EDI from one of Larkspur's two wholesale partners, the system shall create a corresponding sales order in NetSuite (phase two; out of scope for the March go-live).

Acceptance criteria:
- [ ] Given the phase-one release, then no EDI order processing is included.
- [ ] Given phase two, when an EDI order arrives from either of the two wholesale partners, then a corresponding NetSuite sales order exists.

Source: call 2, Dana Ruiz at 00:00:24: "They come in by EDI from our two big wholesale partners."

### R-SLA-1 · Must · non-functional · agreed

When an inventory quantity changes in NetSuite, the system shall make the new quantity visible in Shopify within five minutes.

Acceptance criteria:
- [ ] Given an inventory change is saved in NetSuite at time T, then the updated quantity is visible in Shopify no later than T + 5 minutes.

Source: call 1, Dana Ruiz at 00:00:57: "Inventory changes in NetSuite should show up in Shopify within five minutes."

### R-VOL-1 · Must · non-functional · agreed

The system shall process a normal-day volume of about 2,500 Shopify orders per day into NetSuite sales orders.

Acceptance criteria:
- [ ] Given a day with 2,500 Shopify orders, then 2,500 corresponding sales orders are created in NetSuite with none dropped.

Source: call 2, Sam Okafor at 00:00:47: "Shopify alone is about two thousand five hundred orders on a normal day."

### R-VOL-2 · Must · non-functional · agreed

The system shall process a peak-day volume of about 8,000 orders per day into NetSuite sales orders while still meeting R-SLA-1 and R-SLA-2.

Acceptance criteria:
- [ ] Given a day with 8,000 Shopify orders, then 8,000 corresponding sales orders are created in NetSuite with none dropped.
- [ ] Given a peak day of 8,000 orders, then NetSuite inventory changes still appear in Shopify within 5 minutes and orders land in NetSuite within 10 minutes.

Source: call 1, Dana Ruiz at 00:01:31: "Peak days are more like eight thousand, Black Friday was close to that."

### R-SEC-1 · Must · non-functional · agreed

The system shall authenticate to NetSuite using token-based authentication and shall not use shared passwords.

Acceptance criteria:
- [ ] Given the integration's NetSuite connection configuration, then it uses token-based authentication and contains no shared username/password credentials.

Source: call 1, Dana Ruiz at 00:02:27: "We'd want the same, no shared passwords."

### R-CMP-1 · Must · non-functional · agreed

The system shall process customer addresses only in transit and shall not write them to disk or logs anywhere outside NetSuite and Shopify.

Acceptance criteria:
- [ ] Given orders have been processed by the integration, when the integration's disks, databases, logs, queues and backups are inspected, then no customer address data is found.
- [ ] Given a failed-order Slack alert is sent, then the message contains no customer address.

Source: call 2, Dana Ruiz at 00:01:36: "Legal confirmed: addresses can pass through in transit, but nothing can be written to disk or logs outside NetSuite and Shopify."

### R-ERR-1 · Must · functional · agreed

When a Shopify order fails to create a sales order in NetSuite after all retries, the system shall send a Slack message to the ops-alerts channel and shall not use email for this alert.

Acceptance criteria:
- [ ] Given a Shopify order whose NetSuite sales order creation fails after retries, then a Slack message identifying the failed order is posted in the ops-alerts channel.
- [ ] Given the same failure, then no email alert is sent.

Source: call 2, Sam Okafor at 00:01:16: "For failed orders, send a Slack message to the ops-alerts channel, not email."

### R-RPT-1 · Won't · functional · agreed

The system shall not include a sync health dashboard in phase one; Slack alerts serve as the phase-one monitoring.

Acceptance criteria:
- [ ] Given the phase-one release, then no sync health dashboard is delivered and failed-order visibility is provided by Slack alerts in the ops-alerts channel.

Source: call 2, Dana Ruiz at 00:02:17: "Skip it. The Slack alerts are enough for phase one."

### R-DAT-1 · Must · functional · agreed

The system shall match items between Shopify and NetSuite by SKU.

Acceptance criteria:
- [ ] Given a product with SKU X in NetSuite, when its inventory syncs, then the Shopify product with the same SKU X is updated.
- [ ] Given a Shopify order line with SKU X, then the NetSuite sales order line references the NetSuite item with SKU X.

Source: call 2, Dana Ruiz at 00:00:58: "We match items on SKU."

### R-DAT-2 · Must · functional · agreed

When inventory for an item changes in any of the three NetSuite warehouses, the system shall set the Shopify quantity to the total across all three warehouses.

Acceptance criteria:
- [ ] Given an item with quantities A, B and C in the three NetSuite warehouses, then Shopify shows A + B + C for that item.

Source: call 2, Dana Ruiz at 00:01:07: "We have three warehouses in NetSuite, but Shopify should show the total across all three."

### R-ERR-2 · Must · functional · agreed

When creation of a NetSuite sales order for a Shopify order fails, the system shall retry it three times before sending a failure alert.

Acceptance criteria:
- [ ] Given a NetSuite sales order creation that fails, then the system makes exactly three retry attempts before posting an alert to the ops-alerts Slack channel.
- [ ] Given a retry succeeds, then no failure alert is posted.

Source: call 2, Sam Okafor at 00:01:16: "Retry three times first."

### R-ERR-3 · Must · non-functional · agreed

When a Shopify order still fails to create a NetSuite sales order after the retries, the system shall make the failure visible in the ops-alerts Slack channel within fifteen minutes.

Acceptance criteria:
- [ ] Given an order whose NetSuite creation still fails after three retries, then the failure alert is visible in the ops-alerts Slack channel within 15 minutes.

Source: call 2, Sam Okafor at 00:01:27: "And if it still fails after the retries, it has to be visible within fifteen minutes."

### R-OTH-1 · Must · non-functional · agreed

The system shall keep oversold orders during the spring sale to fewer than twenty.

Acceptance criteria:
- [ ] Given the spring sale period has ended, when oversold orders are counted, then the total is fewer than 20.

Source: call 2, Priya Nair at 00:01:58: "Success for us is fewer than twenty oversold orders during the spring sale."

### R-SLA-2 · Must · non-functional · agreed

When a new order is created in Shopify, the system shall create the corresponding NetSuite sales order within ten minutes.

Acceptance criteria:
- [ ] Given a Shopify order is placed at time T, then the corresponding sales order exists in NetSuite no later than T + 10 minutes.

Source: call 2, Dana Ruiz at 00:02:07: "Orders should land in NetSuite within ten minutes too."

## Constraints

- **C-1** (timeline): Go-live is February fifteenth, giving two weeks of buffer before the spring sale starting March first.  
  Source: Dana Ruiz at 00:01:48: "On the timeline, go-live is February fifteenth, so we have two weeks of buffer before the March first sale."
- **C-2** (organizational): Dana Ruiz gives technical sign-off; the CFO approves the spend.  
  Source: Dana Ruiz at 00:03:19: "I do the technical sign-off; the CFO approves the spend."
- **C-3** (other): Phase one must-haves are inventory sync and order creation; tracking-number flow is nice to have for phase one.  
  Source: Dana Ruiz at 00:02:14: "Inventory and orders are the must-haves."
- **C-4** (compliance): Legal has mandated that customer addresses not be stored outside Larkspur's systems; Legal later confirmed in-transit processing is allowed but nothing may be written to disk or logs outside NetSuite and Shopify.  
  Source: Sam Okafor at 00:02:38: "Legal was very clear about that."
- **C-5** (budget): The CFO approved up to $60,000 for year one, covering software and services together.  
  Source: Priya Nair at 00:00:12: "The CFO approved up to sixty thousand dollars for year one, software and services together."
- **C-6** (other): Wholesale EDI order integration is phase two and not part of the March delivery.  
  Source: Dana Ruiz at 00:00:39: "Wholesale EDI is phase two."

## Assumptions

- **A-1**: 'February fifteenth' and 'March first' refer to February 15, 2027 and March 1, 2027, the first such dates after the call dates in December 2026. (risk if wrong: Delivery plan would target the wrong go-live date.)
- **A-2**: The five-minute window is measured from the moment an inventory change is saved in NetSuite to when it is visible in Shopify. (risk if wrong: The SLA could be tested and designed against the wrong start/end points.)
- **A-4**: The new integration replaces the nightly CSV export for inventory sync. (risk if wrong: Both mechanisms could overwrite each other and reintroduce stale inventory.)
- **A-6**: Because Slack is outside NetSuite and Shopify, failed-order Slack alerts must not include customer addresses. (risk if wrong: Alerts could either violate Legal's restriction or omit information the ops team is allowed to see.)
- **A-7**: Every product has exactly one, identical SKU in Shopify and NetSuite, so no SKU cross-reference table is needed. (risk if wrong: Unmatched or duplicate SKUs would cause inventory updates or order lines to fail.)

## Topic coverage

| Topic | Status | Requirements |
|---|---|---|
| systems | covered | R-SYS-1, R-SYS-2, R-SYS-3, R-SYS-4 |
| data | partial | R-DAT-1, R-DAT-2 |
| volume | partial | R-VOL-1, R-VOL-2 |
| latency_sla | partial | R-SLA-1, R-SLA-2, R-ERR-3 |
| auth_security | partial | R-SEC-1 |
| error_handling | covered | R-ERR-1, R-ERR-2, R-ERR-3 |
| compliance | covered | R-CMP-1 |
| budget | covered | - |
| timeline | covered | - |
| success_criteria | covered | R-OTH-1, R-SLA-1, R-SLA-2 |

## Conflicts to resolve

- Normal daily order volume was first stated as about 2,000 and then corrected to about 3,000 (after adding the wholesale channel). Superseded in call 2. (00:01:26 Sam Okafor; 00:01:40 Sam Okafor)
- Call 1 gave normal-day volume as ~3,000 including wholesale; call 2 clarified wholesale orders arrive by EDI, not Shopify, and Shopify alone is ~2,500/day. Final position: ~2,500 Shopify orders/day (R-VOL-1). (00:01:40 Sam Okafor; 00:00:47 Sam Okafor)

## Open questions

- **Q-3** [latency_sla] Is there an uptime/availability target for the integration? _Why: Inventory (five minutes) and order (ten minutes) latency are defined, but no availability target was given._
- **Q-4** [volume] How many inventory changes (and SKUs) occur per day and at peak hour? _Why: Inventory sync load drives design for the five-minute SLA; only order volumes were given._
- **Q-5** [data] Which fields must be mapped for Shopify orders to NetSuite sales orders (customer, lines, pricing, tax, shipping, payment) and for tracking numbers? _Why: SKU matching and warehouse totals are defined, but order and tracking field mapping is not._
- **Q-6** [auth_security] How should the integration authenticate to Shopify, ShipStation and Slack, and where must credentials be stored? _Why: Only NetSuite token-based authentication was discussed._
- **Q-11** [volume] Does the ~8,000 peak-day figure count Shopify orders only, or did it include wholesale EDI orders? _Why: The normal-day figure was revised down once wholesale was excluded; the peak sizing may also need revision._
- **Q-12** [error_handling] Is the fifteen-minute visibility window measured from when the order was placed or from the final failed retry, and what interval should be used between the three retries? _Why: Retry timing must fit inside the fifteen-minute window and be testable._
- **Q-13** [systems] For phase two, which EDI format/transaction sets and connection method do the two wholesale partners use? _Why: Needed to scope and price phase-two wholesale EDI order integration._
