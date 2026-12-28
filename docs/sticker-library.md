# 表情素材库
所有图片默认归属用户私有数据。配对用户同意收图分类后，Dot 查看实际图片，判断 sticker / ordinary / unknown；不能仅凭后缀或大小猜测。
- 表情：保存图像原文件、必填标签、文字备注（表情内容、情绪、适用场景）、来源。SHA256 去重。
- 普通图片：用于当前对话，不自动加入素材库；unknown 等待判断。
- 自备素材：由用户提供有权使用的文件，放入私有 sticker-seeds/ 后查看并逐个登记。
- 聊天按语境搜索标签与文字备注，挑选合适的图。不要一条一张机械刷屏。
- 同素材可在不同消息场景复用；--context-key 使用当前消息的稳定标识，避免同一场景重复发送。
- 不自动公开上传或分发素材，源代码仓库不包含用户素材。
示例（ordinal/index 以真实队列为准，index 从1开始）：

    python src/attachments.py 10 1
    python src/stickers.py classify --file "$DOTQQ_PRIVATE_DIR/attachments/10-1.png" --origin owner_attachment --label sticker --tags-json '["开心","庆祝"]' --description '闭眼笑，适合开心地庆祝好消息'
    python src/stickers.py list --query 开心
    # 根据检索出的真实文件名发送
    python src/media.py --approved-root "$DOTQQ_PRIVATE_DIR/stickers" --file "$DOTQQ_PRIVATE_DIR/stickers/<sha256>.png" --kind image --context-key reply-10

源文件内容限 QQ HTTPS 允许的媒体域，拒绝重定向或超过5MiB。原生表情编号和普通图片不同，不伪造原生表情。发送是官方API，具体支持以实际机器人权限为准。
