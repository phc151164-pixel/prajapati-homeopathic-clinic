# PHC Smart Clinic release readiness

The first release helps practitioners turn Hindi and Hinglish consultations into editable visit notes, review reference entries with their sources, and reopen the same case at follow-up. Practitioners review notes and rubric suggestions before saving. Clinical decisions remain with the practitioner.

## Current release blockers

| Area | Current evidence | Evidence required to proceed |
| --- | --- | --- |
| Production deployment | Smart Clinic is deliberately restricted to PHC Safety Test. | Verify an isolated production configuration, separate credentials and a reversible rollout. |
| Audio to notes | Prior browser testing used synthetic audio or mocked transcription. | Test actual synthetic recordings in Hindi and Hinglish. Verify speaker assignment, corrections, save and reopen on a second device. |
| AI search | The preview code is deployed. Live OpenAI credentials and a live run have not been verified. AI search uses the built-in repertory corpus. | Verify a live synthetic query, its source paths and pages, and the manual fallback when the provider is unavailable. State source coverage in the UI and in release material. |
| Access and recovery | OPD permissions and synthetic backup recovery were tested. | Test two clinic accounts, a viewer and a clinician. Verify every visit, recording, PDF and search entry point. Configure scheduled backups and perform a restore drill. |
| Patient data | Audio and AI queries have separate flows. | Document what is sent to each provider, retention and deletion options, and who can access each record. Review this before admitting live patient data. |

## Pilot acceptance

1. Prepare a clinician-reviewed set of fictional cases with Hindi and Hinglish audio, multiple speakers, overlapping complaints, negated symptoms and long recordings.
2. Run recording, transcription, note review, rubric review, save, PDF export and follow-up on Chrome desktop and a supported phone. Record correction time, missed facts, wrongly attached qualifiers and save failures.
3. Compare note completion time with the clinic's existing workflow. The proposed pilot target is a 25% reduction in median time with no missed or invented critical facts in the reviewed test cases.
4. Require zero cross-clinic access failures, zero lost saves in the acceptance set and a successful backup restore before inviting patient-data use. Capture test evidence and get practitioner sign-off.
5. Start with an invited pilot. Review usability and support feedback before proposing a public release.

Use [the acceptance testing guide](smart-clinic-testing.md) for repeatable test setup. Production rollout remains gated on explicit approval after pilot evidence is reviewed.
