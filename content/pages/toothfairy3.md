---
title: ToothFairy3
description: Accurate delineation of maxillofacial anatomy in Cone-Beam Computed Tomography (CBCT) is essential for dental planning, but robust automated segmentation…
menu: 2
hatnote: For the folklore figure who collects teeth, see [[Tooth fairy]]. This one segments them instead.
paper:
  title: "ToothFairy3: Scaling CBCT Maxillofacial Segmentation to 77 Classes with U-Mamba2"
  authors:
    - Lumetti, Luca
    - Tan, Zhi Qin
    - Borghi, Lorenzo
    - Van Nistelrooij, Niels
    - Rosati, Gabriele
    - Addison, Owen
    - Yupeng, Li
    - Vinayahalingam, Shankeeth
    - Grana, Costantino
    - Bolelli, Federico
  year: 2026
  date: "2026"
  type: Conference paper
  venue: Medical Image Computing and Computer Assisted Intervention – MICCAI 2026
  venueShort: MICCAI 2026
  record: https://iris.unimore.it/handle/11380/1405369
  pdf: https://iris.unimore.it/retrieve/117b666b-e410-4dd4-8fb5-4c65ec99174e/2026MICCAI_TF3.pdf
  bibkey: lumetti2026toothfairy3
  infobox:
    - [Modality, "CBCT"]
    - [Volumes, "582"]
    - [Classes, "77"]
    - [Architecture, "U-Mamba2"]
categories:
  - 2026 papers
  - MICCAI papers
  - Cone-beam computed tomography
  - Datasets
---

***ToothFairy3: Scaling CBCT Maxillofacial Segmentation to 77 Classes with U-Mamba2*** is a 2026 paper presented at [MICCAI](https://conferences.miccai.org). It releases a large-scale benchmark of cone-beam computed tomography (CBCT) volumes annotated with 77 maxillofacial classes, and introduces U-Mamba2, a U-Net-style network with a Mamba2 state-space block at the bottleneck.[^paper] [[Lorenzo Borghi]] is a co-author.

## Abstract

> Accurate delineation of maxillofacial anatomy in Cone-Beam Computed Tomography (CBCT) is essential for dental planning, but robust automated segmentation remains challenging, due to limited public multi-structure datasets and the high computational burden of 3D deep learning models. We present and release ToothFairy3, a large-scale CBCT benchmark that extends ToothFairy2 with 102 additional fully annotated scans and an expanded taxonomy covering 77 classes, including 32 tooth-specific pulp cavities and small neurovascular structures. ToothFairy3 comprises 582 volumes (over 40000 annotated objects), with 532 released with voxel-level labels and 50 held out for leakage-free, server-side evaluation. We also introduce U-Mamba2, an efficient U-Net-style architecture that inserts a Mamba2 state-space block at the bottleneck to capture global context with favorable computational scaling. Our proposed domain-informed training further improves the learning of maxillofacial anatomies. Across CNN, Transformer, and Mamba baselines, U-Mamba2 achieves competitive Dice/HD95 scores with lower latency and, compared with training on state-of-the-art public CBCT datasets, ToothFairy3-trained models generalize best to the hidden test set, particularly for maxillary structures.

[^paper]: Lumetti, Luca; Tan, Zhi Qin; Borghi, Lorenzo; Van Nistelrooij, Niels; Rosati, Gabriele; Addison, Owen; Yupeng, Li; Vinayahalingam, Shankeeth; Grana, Costantino; Bolelli, Federico (2026). “ToothFairy3: Scaling CBCT Maxillofacial Segmentation to 77 Classes with U-Mamba2”. *Medical Image Computing and Computer Assisted Intervention – MICCAI 2026*. [IRIS](https://iris.unimore.it/handle/11380/1405369)
