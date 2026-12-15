<script setup>
/** 大文件上传页：把上传组件嵌入平台布局，桶名与分片配置来自 public/appconfig.js */
import LargeFileUploader from '@/components/LargeFileUploader.vue'

const appConfig = typeof staticConfig !== 'undefined' ? staticConfig : {}
const bucket = appConfig.minioBucket || '（未配置）'
const chunkMb = appConfig.uploadChunkSizeMb || '64'
</script>

<template>
  <div class="upload-page">
    <el-card shadow="never">
      <LargeFileUploader />
    </el-card>
  </div>
</template>

<style scoped>
.upload-page {
  width: 100%;
}

.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.header-meta {
  display: flex;
  gap: 8px;
}

.tip {
  margin-bottom: 16px;
}
</style>
