const staticConfig = {
    //baseUrl: 'http://10.89.34.70:5800'
    baseUrl: 'http://10.89.34.254:5000',

    // ---------- 大文件上传（分片直传 MinIO）----------
    // 上传基址统一复用上面的 baseUrl（需后端开 CORS），不再单独配置
    // 上传网关前缀：预签名 <前缀>/presign、透传 <前缀>/s3/*、临时分片 <前缀>/incomplete*
    uploadApi: '/other',
    // 对象 key 的默认目录前缀（留空表示桶根目录），页面里可覆盖
    uploadPrefix: 'uploads',
    // 分片大小（MiB）：S3/MinIO 要求单分片 >= 5MiB
    uploadChunkSizeMb: 64,
    // 目标桶名：仅用于页面回显；实际桶名以后端预签名 URL 为准
    minioBucket: 'drivdernet_abc'
}