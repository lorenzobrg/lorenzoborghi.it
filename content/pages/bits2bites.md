---
title: Bits2Bites
description: We introduce Bits2Bites, the first publicly available dataset for occlusal classification from intra-oral scans, comprising 200 paired upper and lower…
menu: 1
hatnote: Not to be confused with [[Bytes2Bites]], a food delivery app that does not exist.
paper:
  title: "Bits2Bites: Intra-oral Scans Occlusal Classification"
  authors:
    - Borghi, Lorenzo
    - Lumetti, Luca
    - Cremonini, Francesca
    - Rizzo, Federico
    - Grana, Costantino
    - Lombardo, Luca
    - Bolelli, Federico
  year: 2025
  date: 2025/09/27
  type: Workshop paper
  venue: Oral and Dental Image Analysis Workshop (ODIN)
  venueShort: ODIN 2025
  record: https://iris.unimore.it/handle/11380/1392748
  pdf: /files/Bits2Bites.pdf
  bibkey: borghi2025bits2bites
  infobox:
    - [Data, "Intra-oral 3D scans (200 paired arches)"]
    - [Task, "Occlusal classification"]
categories:
  - 2025 papers
  - First-author papers by Lorenzo Borghi
  - Intra-oral scans
  - Papers with puns in the title
---

***Bits2Bites: Intra-oral Scans Occlusal Classification*** is a 2025 research paper by [[Lorenzo Borghi]] and colleagues, presented at the Oral and Dental Image Analysis (ODIN) workshop in Daejeon, South Korea. It introduces the first publicly available dataset for classifying dental occlusion (how the upper and lower teeth meet) directly from intra-oral 3D scans, together with a multi-task benchmark.[^paper] It is Borghi's first first-author publication.

## Abstract

> We introduce Bits2Bites, the first publicly available dataset for occlusal classification from intra-oral scans, comprising 200 paired upper and lower dental arches annotated across multiple clinically relevant dimensions (sagittal, vertical, transverse, and midline relationships). Leveraging this resource, we propose a multi-task learning benchmark that jointly predicts five occlusal traits from raw 3D point clouds using state-of-the-art point-based neural architectures. Our approach includes extensive ablation studies assessing the benefits of multi-task learning against single-task baselines, as well as the impact of automatically-predicted anatomical landmarks as input features. Results demonstrate the feasibility of directly inferring comprehensive occlusion information from unstructured 3D data, achieving promising performance across all tasks. Our entire dataset, code, and pretrained models are publicly released to foster further research in automated orthodontic diagnosis.

[^paper]: Borghi, Lorenzo; Lumetti, Luca; Cremonini, Francesca; Rizzo, Federico; Grana, Costantino; Lombardo, Luca; Bolelli, Federico (2025). “Bits2Bites: Intra-oral Scans Occlusal Classification”. *Oral and Dental Image Analysis Workshop (ODIN)*. [IRIS](https://iris.unimore.it/handle/11380/1392748)
