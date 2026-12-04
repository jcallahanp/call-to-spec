Subject: Follow-up questions from our call (2026-12-10)

Thanks for the time on the call. To finish the spec, we need a few answers:

1. What is the budget for this integration?
2. What are the exact pilot start date, the two pilot clinics, and the target date for full rollout to all fourteen clinics?
3. How will success be measured, for example a target cut in the roughly two hours a day per clinic of manual entry, or a maximum sync failure rate?
4. Which booking fields must map to athenahealth, and how should patients be matched: existing patient lookup, or creating new patients?
5. Should reschedules in Calendly be synced, and how should they be handled?
6. How do Calendly event types or calendars map to the fourteen clinics and to athenahealth departments or providers?
7. How should the integration authenticate to Calendly, and what are the security requirements for stored patient data and credentials (encryption, access control, audit logging)?
8. How should non-outage failures be handled, such as validation errors or a slot that is unavailable in athenahealth, and who should be alerted and how quickly?
9. What is the peak booking rate, for example per hour or at morning open, and is growth expected beyond about 900 bookings a day?
10. Are there HIPAA-related requirements on data retention, audit logs, or where data may be hosted?
