# Facebook Group Publisher

Tool tự động đăng cùng một nội dung lên nhiều Facebook Group.

## Language

**Group**:
A Facebook Group (nhóm) that receives a **Group Post**. The target of this tool; not a Facebook Page.
_Avoid_: Page, trang, fanpage

**Cluster**:
A named collection of **Groups** (cụm) used to pick several **Groups** at once when starting a **Campaign**. A **Group** may belong to multiple **Clusters**; a **Cluster** may include disabled **Groups**, but only enabled **Groups** are selected when starting.
_Avoid_: folder, tag, bộ nhóm

**Canonical Content**:
The source content of a **Campaign**: body text, a set of media, and an optional link.
_Avoid_: template, post gốc

**Variant**:
A wording of the **Canonical Content** available for assignment to **Groups** in a **Campaign**. A **Campaign** with a single **Variant** sends identical content to every **Group**; multiple **Variants** are optional.
_Avoid_: version, bản sao

**Campaign**:
A single run that publishes one **Canonical Content**, through its **Variants**, to a selected set of **Groups**.
_Avoid_: batch, chiến dịch

**Group Post**:
The publication of one **Variant** into one **Group** within a **Campaign**. It may be live, pending admin approval, failed, or skipped.
_Avoid_: post, bài đăng

## Cập nhật ứng dụng

**Bản cập nhật**:
A newly published version of the tool (x.y.z) that the user installs from inside the running app; distinct from a content **Variant**.
_Avoid_: version (cho Variant), phiên bản nội dung

**Bản vá**:
The difference from the running **Bản cập nhật** to a newer one, applied locally instead of downloading the whole tool again.
_Avoid_: bản sửa lỗi, patch nội dung
