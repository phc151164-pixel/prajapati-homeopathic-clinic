# PHC reference library

Development only. Do not deploy to production until authorization and tests are complete.

## Scope
- Historical educational reference catalog, Hindi and English metadata and search.
- Source edition, author, publication date, provenance, rights status and translation review for every imported text.
- Only verified public-domain or licensed editions. No automated treatment selection, remedy ranking, dosage or diagnosis.
- Doctor-only authorization enforced server-side using existing verified admin role; do not rely on hiding navigation.
- Personal bookmarks scoped to authenticated owner; no patient data in library search or logs.
- Test using PHC Safety Test with synthetic data only. Do not copy production records.

## Acceptance tests
- Anonymous and non-doctor requests denied; authorized clinician can search permitted references.
- Hindi and English title search; mobile-friendly reading and bookmarks.
- Unverified editions are not published; source citations visible.
- Existing booking, payment, and notification flows unchanged.

## Candidate catalog (rights not yet verified)
- J. T. Kent, Repertory of the Homoeopathic Materia Medica.
- William Boericke, Pocket Manual of Homoeopathic Materia Medica.
- Samuel Hahnemann, Organon of Medicine.
- Hindi translations: verify edition rights or commission original reviewed translations of public-domain originals.

### Indian Mind-rubric references (rights review, 2026-12-02)

| Title | Official source | Status |
| --- | --- | --- |
| *Reverse Repertory of the Mind: Words to Mental Rubrics*, Muhammed Rafeeque and J. P. Salini (ISBN 9788131918029) | [B. Jain Books](https://www.bjainbooks.com/products/reverse-repertory-of-mind) | Paperback listed. Full-text download and app reuse permission unverified. |
| *Integrated Homoeopathic Repertory, Vol. I: Mind*, Jugal Kishore | [Author's clinic](https://drjugalkishoresclinic.com/volumes.htm) | Vol. I listed. The [Narayana excerpt](https://cdn.narayana-verlag.de/homeopathy/pdf/Integrated-Homeopathic-Repertory-Jugal-Kishore.01611_1.pdf) is from Generalities and prohibits copying. |
| *Perceiving Rubrics of the Mind*, Farokh J. Master (ISBN 9788131902462) | [B. Jain Books](https://www.bjainbooks.com/products/perceiving-rubrics-of-mind) | Paperback and [reading excerpt](https://www.narayana-verlag.com/homeopathy/pdf/Perceiving-Rubrics-of-the-Mind-Farokh-J-Master.00066_2Perceiving_Rubrics_Of_The_Mind.pdf) available. The excerpt prohibits copying. Full-text download and app reuse permission unverified. |

Request edition-specific digital source files and permission from B. Jain or Kishores Publications for OCR, indexing, Hindi/Hinglish adaptation and authenticated in-app use. Record edition and page references before importing licensed material. PHC's original spoken phrases use the existing Kent index.
