---
title: IOP-Compass
description: Intraoral photographs (IOPs) provide a low-cost record of tooth appearance, alignment, soft tissue, and occlusal relationships. We present IOP-Compass, a…
menu: 3
paper:
  title: A Public Dataset for Tooth Segmentation in Multi-View Intraoral Photographs
  authors:
    - Zelelew, Yibeltal Assefa
    - Borghi, Lorenzo
    - Marchesini, Kevin
    - Lugli, Matteo
    - Grana, Costantino
    - Bolelli, Federico
  year: 2026
  date: "2026"
  type: Dataset paper
  venue: Medical Image Computing and Computer Assisted Intervention – MICCAI 2026 Satellite Events
  venueShort: MICCAI 2026 Satellite Events
  record: https://iris.unimore.it/handle/11380/1416248
  pdf: https://iris.unimore.it/retrieve/1e77e266-8076-4d57-926d-3bed65d56e29/paper.pdf
  code: https://github.com/AImageLab-zip/IOP-Compass
  bibkey: zelelew2026iopcompass
  infobox:
    - [Modality, "Intraoral photographs"]
    - [Size, "5,000 photographs, 1,000 patients"]
    - [Task, "View classification, tooth instance segmentation"]
categories:
  - 2026 papers
  - MICCAI papers
  - Intraoral photographs
  - Datasets
---

**IOP-Compass** is a dataset, benchmark and annotation resource for intraoral photographs, presented in the 2026 paper *A Public Dataset for Tooth Segmentation in Multi-View Intraoral Photographs* at the MICCAI 2026 satellite events. It contains 5,000 standardized clinical photographs from 1,000 patients, five views each, with expert-verified tooth masks labelled with FDI numbers.[^paper] [[Lorenzo Borghi]] is a co-author.

## Abstract

> Intraoral photographs (IOPs) provide a low-cost record of tooth appearance, alignment, soft tissue, and occlusal relationships. We present IOP-Compass, a dataset, benchmark, and annotation resource built on 1,000 patients from the Bite2Text collection. It comprises 5,000 standardized clinical photographs, five views per patient, with view labels and expert-verified tooth-instance masks carrying FDI numbers, together with frozen patient-disjoint splits. The dataset was produced through a browser-based human-in-the-loop annotation platform that we also released. Using IOP-Compass, we benchmark a pipeline representative of the current literature for view classification, region-of-interest extraction, and FDI-aware tooth instance segmentation, providing reference results and ablations across alternative pipeline components. View classification is near-saturated on the benchmark, while FDI-aware instance segmentation remains the main challenge. Both the dataset and code are publicly released.

[^paper]: Zelelew, Yibeltal Assefa; Borghi, Lorenzo; Marchesini, Kevin; Lugli, Matteo; Grana, Costantino; Bolelli, Federico (2026). “A Public Dataset for Tooth Segmentation in Multi-View Intraoral Photographs”. *Medical Image Computing and Computer Assisted Intervention – MICCAI 2026 Satellite Events*. [IRIS](https://iris.unimore.it/handle/11380/1416248)
