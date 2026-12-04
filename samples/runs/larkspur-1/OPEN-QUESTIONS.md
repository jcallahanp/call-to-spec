Subject: Follow-up questions from our call (2026-12-02)

Thanks for the time on the call. To finish the spec, we need a few answers:

1. How should the ops team be notified when an order fails to create in NetSuite (email or another channel), who should receive it, and should failed orders be retried automatically?
2. What is the budget for this project, and what does the CFO need in order to approve the spend?
3. Which order fields (items, prices, taxes, shipping, customer) and inventory fields need to map between Shopify and NetSuite, and how are products matched between the two systems (e.g., SKU)?
4. How many SKUs and how many inventory changes per day must be synced, and do wholesale-channel orders also come through Shopify?
5. How quickly must a Shopify order appear as a NetSuite sales order, and are there uptime or availability targets?
6. How should the integration authenticate to Shopify and ShipStation, and are there other security requirements (e.g., credential storage, access control)?
7. Does the restriction on storing customer addresses outside Larkspur's systems also cover transient processing, queues and logs in the integration platform, and are there other legal or data-protection requirements?
8. Beyond the five-minute inventory target, what measurable outcomes define success (e.g., target number of oversold orders, elimination of manual order entry)?
9. Should the sync-health dashboard be included, and if so, in which phase?

We also heard two different answers on these points; which is right?

- Normal-day order volume was first given as about two thousand orders per day, then corrected to about three thousand since the wholesale channel was added. The corrected figure (three thousand) is used in R-VOL-1.
