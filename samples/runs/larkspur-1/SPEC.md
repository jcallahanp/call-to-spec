# SPEC: Larkspur Home Goods

Calls 1 (latest 2026-12-02). Participants: Dana Ruiz (Director of IT, customer), Sam Okafor (Ops Manager, customer), Alex Rivera (Solutions Engineer, vendor)

> The transcript is evidence. This spec is the contract. Build from this file.

## Summary

Larkspur sells online through Shopify, but inventory lives in NetSuite and the two sync only once a night by CSV export, which led to about four hundred oversold orders last December and to sales orders being keyed in by hand. They want NetSuite inventory changes to appear in Shopify within five minutes and every Shopify order to create a NetSuite sales order automatically, with ShipStation tracking sync as a phase-one nice-to-have. It must be live before the spring sale starting March first.

## Requirements

### R-SYS-1 · Must · functional · agreed

When an inventory level changes in NetSuite, the system shall update the corresponding inventory level in Shopify.

Acceptance criteria:
- [ ] Given an item's inventory quantity is changed in NetSuite, when the sync runs, then the same item in Shopify shows the new quantity.
- [ ] Given the integration is live, then the nightly CSV export is no longer needed to update Shopify inventory.

Source: call 1, Dana Ruiz at 00:00:57: "Inventory changes in NetSuite should show up in Shopify within five minutes."

### R-SLA-1 · Must · non-functional · agreed

The system shall reflect each NetSuite inventory change in Shopify within five minutes.

Acceptance criteria:
- [ ] Given an inventory change is saved in NetSuite at time T, when Shopify is checked at T + 5 minutes, then Shopify shows the updated quantity.
- [ ] Given a test run of inventory changes, then 100% of them appear in Shopify within 5 minutes.

Source: call 1, Dana Ruiz at 00:00:57: "That's the number our CFO signed off on."

### R-SYS-2 · Must · functional · agreed

When a new order is placed in Shopify, the system shall automatically create a corresponding sales order in NetSuite.

Acceptance criteria:
- [ ] Given a new order is placed in Shopify, when the integration processes it, then a matching sales order exists in NetSuite without manual entry.
- [ ] Given 100 test orders placed in Shopify, then 100 sales orders are created in NetSuite and none are keyed in by hand.

Source: call 1, Sam Okafor at 00:01:10: "every new Shopify order has to create a sales order in NetSuite automatically"

### R-VOL-1 · Must · non-functional · agreed

The system shall process normal-day order volume of about three thousand orders per day.

Acceptance criteria:
- [ ] Given a load test of 3,000 Shopify orders over one day, then all 3,000 sales orders are created in NetSuite.
- [ ] Given the 3,000-orders-per-day load, then the five-minute inventory sync target in R-SLA-1 is still met.

Source: call 1, Sam Okafor at 00:01:40: "normal days are closer to three thousand now since we added the wholesale channel"

### R-VOL-2 · Must · non-functional · agreed

The system shall process peak-day order volume of about eight thousand orders per day.

Acceptance criteria:
- [ ] Given a load test of 8,000 Shopify orders over one day, then all 8,000 sales orders are created in NetSuite.
- [ ] Given the 8,000-orders-per-day load, then the five-minute inventory sync target in R-SLA-1 is still met.

Source: call 1, Dana Ruiz at 00:01:31: "Peak days are more like eight thousand, Black Friday was close to that."

### R-SYS-3 · Could · functional · agreed

When ShipStation records a tracking number for an order, the system shall send the tracking number to the matching Shopify order so the customer receives the shipping email.

Acceptance criteria:
- [ ] Given a shipment with a tracking number is created in ShipStation, when the sync runs, then the matching Shopify order shows that tracking number.
- [ ] Given the tracking number is posted to Shopify, then the customer receives Shopify's shipping email.

Source: call 1, Dana Ruiz at 00:01:57: "Tracking numbers need to flow back to Shopify so customers get the shipping email."

### R-SEC-1 · Must · non-functional · agreed

The system shall authenticate to NetSuite using token-based authentication and shall not use shared passwords.

Acceptance criteria:
- [ ] Given the integration's NetSuite connection configuration, then it uses token-based authentication credentials.
- [ ] Given a review of the integration configuration, then no shared username/password credentials are present.

Source: call 1, Dana Ruiz at 00:02:27: "We'd want the same, no shared passwords."

### R-CMP-1 · Must · non-functional · agreed

The system shall not store customer addresses anywhere outside Larkspur's own systems.

Acceptance criteria:
- [ ] Given orders containing customer addresses have been processed, when the integration's storage, queues and logs are inspected, then no customer address data is found persisted outside Larkspur's systems.

Source: call 1, Sam Okafor at 00:02:38: "customer addresses can't be stored anywhere outside our systems"

### R-ERR-1 · Must · functional · agreed

When a Shopify order fails to create a sales order in NetSuite, the system shall notify the operations team.

Acceptance criteria:
- [ ] Given a Shopify order whose NetSuite sales order creation fails, then a member of Sam Okafor's operations team receives a notification identifying that order.

Source: call 1, Sam Okafor at 00:02:54: "Someone on my team needs to know."

### R-RPT-1 · Could · functional · tentative

The system shall provide a dashboard showing sync health.

Acceptance criteria:
- [ ] Given the dashboard is opened, then it shows the current status of the inventory and order syncs.

Source: call 1, Alex Rivera at 00:03:26: "I could also add a dashboard showing sync health."

## Constraints

- **C-1** (timeline): The integration must be live before the spring sale, which starts March first.  
  Source: Dana Ruiz at 00:03:08: "We need this live before the spring sale, which starts March first."
- **C-2** (organizational): Dana Ruiz gives technical sign-off; the CFO approves the spend.  
  Source: Dana Ruiz at 00:03:19: "I do the technical sign-off; the CFO approves the spend."
- **C-3** (other): Phase one must-haves are inventory sync and order creation; ShipStation tracking sync is nice to have for phase one.  
  Source: Dana Ruiz at 00:02:14: "Inventory and orders are the must-haves."

## Assumptions

- **A-1**: "March first" means the first March 1 after the call date of 2026-12-02. (risk if wrong: The delivery plan would target the wrong go-live date.)
- **A-2**: Inventory sync is one-way, from NetSuite (the source of inventory) to Shopify. (risk if wrong: If Shopify-side inventory changes must also flow back to NetSuite, a second sync direction and conflict handling are needed.)
- **A-3**: The peak figure of about eight thousand orders per day still applies after the wholesale channel was added; Sam's correction changed only the normal-day figure. (risk if wrong: Peak capacity could be undersized if wholesale raised peak volume too.)

## Topic coverage

| Topic | Status | Requirements |
|---|---|---|
| systems | covered | R-SYS-1, R-SYS-2, R-SYS-3 |
| data | partial | R-SYS-1, R-SYS-2, R-CMP-1 |
| volume | partial | R-VOL-1, R-VOL-2 |
| latency_sla | partial | R-SLA-1 |
| auth_security | partial | R-SEC-1 |
| error_handling | partial | R-ERR-1 |
| compliance | partial | R-CMP-1 |
| budget | missing | - |
| timeline | covered | - |
| success_criteria | partial | R-SLA-1, R-SYS-2 |

## Conflicts to resolve

- Normal-day order volume was first given as about two thousand orders per day, then corrected to about three thousand since the wholesale channel was added. The corrected figure (three thousand) is used in R-VOL-1. (00:01:26 Sam Okafor; 00:01:40 Sam Okafor)

## Open questions

- **Q-1** [error_handling] How should the ops team be notified when an order fails to create in NetSuite (email or another channel), who should receive it, and should failed orders be retried automatically? _Why: The customer has not decided on failure handling, and the build needs a defined notification channel and retry behavior._
- **Q-2** [budget] What is the budget for this project, and what does the CFO need in order to approve the spend? _Why: No budget was discussed, and the CFO must approve the spend._
- **Q-3** [data] Which order fields (items, prices, taxes, shipping, customer) and inventory fields need to map between Shopify and NetSuite, and how are products matched between the two systems (e.g., SKU)? _Why: Field mapping and item matching are needed to build the order and inventory syncs._
- **Q-4** [volume] How many SKUs and how many inventory changes per day must be synced, and do wholesale-channel orders also come through Shopify? _Why: Only order volumes were given; inventory update volume and the wholesale order path drive sync design and capacity._
- **Q-5** [latency_sla] How quickly must a Shopify order appear as a NetSuite sales order, and are there uptime or availability targets? _Why: A latency target was given only for inventory sync._
- **Q-6** [auth_security] How should the integration authenticate to Shopify and ShipStation, and are there other security requirements (e.g., credential storage, access control)? _Why: Authentication was specified only for NetSuite._
- **Q-7** [compliance] Does the restriction on storing customer addresses outside Larkspur's systems also cover transient processing, queues and logs in the integration platform, and are there other legal or data-protection requirements? _Why: This decides whether the integration can buffer or log order payloads that contain addresses._
- **Q-8** [success_criteria] Beyond the five-minute inventory target, what measurable outcomes define success (e.g., target number of oversold orders, elimination of manual order entry)? _Why: Success criteria are needed for acceptance and sign-off._
- **Q-9** [reporting] Should the sync-health dashboard be included, and if so, in which phase? _Why: The vendor suggested it, but the customer only said "Maybe."_
