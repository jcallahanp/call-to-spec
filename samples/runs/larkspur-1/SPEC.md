# SPEC: Larkspur Home Goods

Calls 1 (latest 2026-12-02). Participants: Dana Ruiz (Director of IT, customer), Sam Okafor (Ops Manager, customer), Alex Rivera (Solutions Engineer, vendor)

> The transcript is evidence. This spec is the contract. Build from this file.

## Summary

Larkspur's Shopify storefront and NetSuite inventory sync only once a night via CSV export, so the business oversells during the day (about four hundred oversold orders last December) and staff key orders into NetSuite by hand. They want NetSuite inventory changes reflected in Shopify within five minutes and every Shopify order created automatically as a NetSuite sales order, with ShipStation tracking flowing back to Shopify as a nice-to-have. It must be live before the spring sale starting March first.

## Requirements

### R-SYS-1 · Must · functional · agreed

When an inventory quantity changes in NetSuite, the system shall update the corresponding item's available inventory in Shopify.

Acceptance criteria:
- [ ] Given an item whose inventory quantity is changed in NetSuite, when the sync runs, then the Shopify available quantity for that item equals the new NetSuite quantity.
- [ ] Given the integration is live, then no nightly CSV export is required to keep Shopify inventory current.

Source: call 1, Dana Ruiz at 00:00:57: "Inventory changes in NetSuite should show up in Shopify within five minutes."

### R-SLA-1 · Must · non-functional · agreed

When an inventory quantity changes in NetSuite, the system shall reflect the change in Shopify within five minutes.

Acceptance criteria:
- [ ] Given an inventory change saved in NetSuite at time T, then the Shopify quantity matches by T + 5 minutes.
- [ ] Measured across the test set, 100% of inventory changes appear in Shopify within 5 minutes.

Source: call 1, Dana Ruiz at 00:00:57: "Inventory changes in NetSuite should show up in Shopify within five minutes."

### R-SYS-2 · Must · functional · agreed

When a new order is placed in Shopify, the system shall automatically create a corresponding sales order in NetSuite.

Acceptance criteria:
- [ ] Given a new Shopify order, when it is placed, then a NetSuite sales order referencing that Shopify order exists without any manual entry.
- [ ] Given a test day of orders, then 0 orders require manual keying into NetSuite by the Ops team.

Source: call 1, Sam Okafor at 00:01:10: "every new Shopify order has to create a sales order in NetSuite automatically."

### R-VOL-1 · Must · non-functional · agreed

The system shall process about 3,000 orders per normal day and up to about 8,000 orders on peak days.

Acceptance criteria:
- [ ] Given a load test of 3,000 orders in one day, then every order produces a NetSuite sales order and inventory sync stays within 5 minutes.
- [ ] Given a load test of 8,000 orders in one day, then every order produces a NetSuite sales order and inventory sync stays within 5 minutes.

Source: call 1, Sam Okafor at 00:01:40: "normal days are closer to three thousand now since we added the wholesale channel."

### R-SYS-3 · Could · functional · agreed

When ShipStation records a tracking number for a shipment, the system shall send the tracking number to the matching Shopify order so the customer receives the shipping email.

Acceptance criteria:
- [ ] Given a shipment with a tracking number in ShipStation, then the matching Shopify order shows that tracking number.
- [ ] Given the tracking number is written to Shopify, then the customer shipping email is sent for that order.

Source: call 1, Dana Ruiz at 00:01:57: "Tracking numbers need to flow back to Shopify so customers get the shipping email."

### R-SEC-1 · Must · non-functional · agreed

The system shall connect to NetSuite using token-based authentication and shall not use shared passwords.

Acceptance criteria:
- [ ] Given the deployed integration configuration, then the NetSuite connection uses token-based authentication credentials.
- [ ] Given a review of the integration configuration and secrets, then no shared password is used to access NetSuite.

Source: call 1, Dana Ruiz at 00:02:27: "We'd want the same, no shared passwords."

### R-CMP-1 · Must · non-functional · agreed

The system shall not store customer addresses anywhere outside Larkspur's own systems.

Acceptance criteria:
- [ ] Given orders processed by the integration, then no customer address data is persisted in any integration-owned datastore, queue, or log outside Larkspur's systems.
- [ ] Given an audit of integration storage after a test run, then 0 customer address records are found.

Source: call 1, Sam Okafor at 00:02:38: "customer addresses can't be stored anywhere outside our systems."

### R-ERR-1 · Must · functional · agreed

When a Shopify order fails to create in NetSuite, the system shall notify a member of the Ops team.

Acceptance criteria:
- [ ] Given a Shopify order whose NetSuite sales order creation fails, then a notification identifying the failed order reaches a designated Ops team member (channel to be confirmed; email suggested).

Source: call 1, Sam Okafor at 00:02:54: "Someone on my team needs to know."

### R-RPT-1 · Could · functional · tentative

The system shall provide a dashboard showing sync health.

Acceptance criteria:
- [ ] Given the integration is running, then a dashboard displays the current status of the inventory and order syncs.

Source: call 1, Alex Rivera at 00:03:26: "I could also add a dashboard showing sync health."

## Constraints

- **C-1** (timeline): The integration must be live before the spring sale, which starts March first.  
  Source: Dana Ruiz at 00:03:08: "We need this live before the spring sale, which starts March first."
- **C-2** (organizational): Dana Ruiz gives technical sign-off; the CFO approves the spend.  
  Source: Dana Ruiz at 00:03:19: "I do the technical sign-off; the CFO approves the spend."
- **C-3** (other): Phase one must-have scope is inventory sync and order creation; ShipStation tracking is nice to have for phase one.  
  Source: Dana Ruiz at 00:02:14: "Inventory and orders are the must-haves."

## Assumptions

- **A-1**: "March first" refers to March 1, 2027, the first March after the call date of 2026-12-02. (risk if wrong: The delivery plan would target the wrong go-live date.)
- **A-2**: Wholesale channel orders, which raised normal volume to about 3,000 per day, also flow through Shopify and are in scope for order creation. (risk if wrong: Volume sizing and the scope of order sync could be wrong if wholesale orders come from a different system.)
- **A-3**: Items can be matched one-to-one between NetSuite and Shopify by a shared identifier such as SKU. (risk if wrong: Inventory updates could not be applied reliably without a mapping table or extra matching logic.)
- **A-4**: About 8,000 orders per day is the design peak volume. (risk if wrong: The integration could be undersized for Black Friday or other peak events.)

## Topic coverage

| Topic | Status | Requirements |
|---|---|---|
| systems | covered | R-SYS-1, R-SYS-2, R-SYS-3 |
| data | partial | R-SYS-1, R-SYS-2 |
| volume | partial | R-VOL-1 |
| latency_sla | partial | R-SLA-1 |
| auth_security | partial | R-SEC-1 |
| error_handling | partial | R-ERR-1 |
| compliance | partial | R-CMP-1 |
| budget | missing | - |
| timeline | covered | - |
| success_criteria | partial | R-SLA-1, R-SYS-2 |

## Conflicts to resolve

- Sam first gave normal daily order volume as about two thousand, then corrected it to about three thousand after the wholesale channel was added. The final position used is about 3,000 per normal day. (00:01:26 Sam Okafor; 00:01:40 Sam Okafor)

## Open questions

- **Q-1** [data] Which fields must map from a Shopify order to a NetSuite sales order, and how are items matched between NetSuite and Shopify (SKU or another key)? _Why: Data mapping defines the build, and the customer described no fields or matching key._
- **Q-2** [volume] Do wholesale channel orders come through Shopify, and what is the peak hourly order rate on a peak day? _Why: Throughput and rate-limit design depend on burst volume and on which channels are in scope._
- **Q-3** [latency_sla] How quickly must a Shopify order appear as a NetSuite sales order, and what availability or uptime is expected for the integration? _Why: Only the inventory latency (five minutes) was given, so the order sync and uptime targets are undefined._
- **Q-4** [auth_security] How should the integration authenticate to Shopify and ShipStation, and who manages the credentials? _Why: Only NetSuite authentication was discussed._
- **Q-5** [error_handling] How should the Ops team be notified of failed orders (email or another channel), who receives the notifications, and should failures be retried automatically? What should happen when an inventory update fails? _Why: The customer said someone must know but has not decided how, and retry behavior is undefined._
- **Q-6** [compliance] Does the restriction on storing customer addresses outside Larkspur's systems also cover transient processing, queues, and logs inside the integration platform? Can Legal confirm the exact rule? _Why: It determines whether the integration can buffer or log order payloads that contain addresses._
- **Q-7** [budget] What budget has the CFO allocated for this project, and is there a cost ceiling for ongoing run costs? _Why: No budget was discussed, and the CFO must approve the spend._
- **Q-8** [success_criteria] Beyond the five-minute inventory sync, what measurable outcomes define success (for example, zero oversold orders or zero manually keyed orders)? _Why: Sign-off needs agreed, testable success criteria._
