# AWS Image Processing Pipeline

A serverless image processing pipeline built with AWS CDK and TypeScript. This project demonstrates how to build a scalable, event-driven architecture using AWS Lambda, S3, DynamoDB, SQS, and API Gateway with secure presigned URL access for images.

## 🏗️ Architecture Overview

This is a **single-stack** serverless pipeline that processes images through a complete workflow:

### 📦 Infrastructure Components
- **2 S3 Buckets**: Source bucket for uploads, processed bucket for results
- **2 DynamoDB Tables**: Images metadata and processing status tracking
- **SQS Queue**: Image processing queue with dead letter queue for failure handling
- **Lambda Layer**: Sharp image processing library
- **API Gateway**: RESTful API with organized endpoints

### 🔄 Pipeline Flow

```
1. POST /images/upload-url → Generate presigned URL & create ImageId
                                      ↓
2. Client uploads to S3 → S3 Event → Update records & queue processing
                                      ↓
3. SQS Queue → Process image → Generate thumbnail → Update status
                                      ↓
4. GET /images/{imageId}/status → Check processing status
5. GET /images/{imageId} → Get presigned read URLs for both images
```

## 🔧 Lambda Functions

### 1. Generate Presigned URL (`generate-presigned-url`)
- **Trigger**: `POST /images/upload-url`
- **Purpose**: Creates secure S3 upload URLs and initializes database records
- **Runtime**: Node.js 22.x (ARM64)
- **Returns**: ImageId, presigned upload URL, expiration time

### 2. Handle S3 Events (`handle-s3-events`)
- **Trigger**: S3 Object Created events
- **Purpose**: Updates database records and queues image for processing
- **Runtime**: Node.js 22.x (ARM64)

### 3. Process Image (`process-image`)
- **Trigger**: SQS queue messages
- **Purpose**: Downloads, processes (400x400 thumbnail), and uploads processed images
- **Runtime**: Node.js 22.x (ARM64) with Sharp layer
- **Processing**: Creates JPEG thumbnails with 90% quality
- **Timeout**: 5 minutes

### 4. Get Status (`get-status`)
- **Trigger**: `GET /images/{imageId}/status`
- **Purpose**: Returns current processing status
- **Runtime**: Node.js 22.x (ARM64)

### 5. Get Image Data (`get-image-data`)
- **Trigger**: `GET /images/{imageId}`
- **Purpose**: Returns image metadata with presigned read URLs
- **Runtime**: Node.js 22.x (ARM64)
- **Returns**: Secure 1-hour presigned URLs for both source and processed images

## 🌐 API Endpoints

All endpoints are organized under `/images/` with CORS enabled:

### `POST /images/upload-url`
Generate a presigned URL for image upload.

**Request:**
```json
{
  "fileName": "my-photo.jpg",
  "contentType": "image/jpeg"
}
```

**Response:**
```json
{
  "imageId": "fe34eef7-8961-4c94-862a-95f3e63bd6f1",
  "uploadUrl": "https://s3-presigned-url-for-upload...",
  "expiresIn": 300
}
```

### `GET /images/{imageId}/status`
Check processing status of an uploaded image.

**Response:**
```json
{
  "imageId": "fe34eef7-8961-4c94-862a-95f3e63bd6f1",
  "processingStatus": "Success",
  "createdAt": "2025-10-09T02:14:57.717Z",
  "updatedAt": "2025-10-09T02:15:00.562Z",
  "completedAt": "2025-10-09T02:15:00.562Z",
  "errorMessage": null
}
```

### `GET /images/{imageId}` ⭐ **New!**
Get image metadata with secure presigned read URLs.

**Response:**
```json
{
  "imageId": "fe34eef7-8961-4c94-862a-95f3e63bd6f1",
  "createdAt": "2025-10-09T02:14:57.717Z",
  "sourceUrl": "https://s3-presigned-url-for-original-image...",
  "processedUrl": "https://s3-presigned-url-for-processed-image..."
}
```

## 🗄️ Database Schema

### Images Table
- **Partition Key**: `ImageId` (String)
- **Attributes**: 
  - `CreatedAt`: ISO timestamp
  - `OriginalObjectKey`: S3 key for source image
  - `ProcessedObjectKey`: S3 key for processed image (null until processing completes)

### ProcessingStatus Table
- **Partition Key**: `ImageId` (String)
- **Attributes**:
  - `ProcessingStatus`: "Processing" | "Success" | "Failure"
  - `CreatedAt`, `UpdatedAt`, `CompletedAt`: ISO timestamps
  - `ErrorMessage`: Error details (if failed)

## 🛠️ Prerequisites

- **Node.js 18+** 
- **AWS CLI** configured with appropriate credentials
- **AWS CDK v2**: `npm install -g aws-cdk`

## 🚀 Deployment

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Bootstrap CDK (first time only):**
   ```bash
   cdk bootstrap
   ```

3. **Deploy the stack:**
   ```bash
   cdk deploy
   ```

4. **Note the API Gateway URL** from the deployment output.

## 🧪 Testing

The project includes a comprehensive test script:

```bash
npm run test-pipeline
```

This script will:
- ✅ Generate presigned upload URL
- ✅ Upload a test image
- ✅ Monitor processing status
- ✅ Verify presigned read URLs work
- ✅ Test all API endpoints

## 📋 Available Commands

- `npm run build` - Compile TypeScript
- `npm run watch` - Watch for changes and compile
- `npm run test` - Run Jest unit tests
- `npm run test-pipeline` - Run end-to-end pipeline test
- `cdk deploy` - Deploy the stack
- `cdk diff` - Compare deployed vs. current state
- `cdk synth` - Generate CloudFormation template
- `cdk destroy` - Remove all resources

## 🖼️ Image Processing Details

The pipeline processes images using the Sharp library:

- **Thumbnail Size**: 400x400 pixels (maintains aspect ratio)
- **Format**: JPEG with 90% quality
- **Optimization**: Progressive encoding for web
- **Fit Strategy**: "inside" (no cropping, won't enlarge small images)

To modify processing, edit `src/lambda-functions/process-image/index.ts`.

## 🔒 Security Features

- **Presigned URLs**: Time-limited secure access (5 min upload, 1 hour read)
- **Private S3 Buckets**: All public access blocked
- **IAM Least Privilege**: Each Lambda has minimal required permissions
- **CORS Enabled**: Ready for web frontend integration
- **Error Handling**: Failed processing goes to Dead Letter Queue

## 📊 Monitoring & Observability

- **CloudWatch Logs**: Automatic logging for all Lambda functions
- **Dead Letter Queue**: Failed processing messages for investigation
- **DynamoDB Status Tracking**: Real-time processing status updates
- **CDK Outputs**: Important resource names and URLs

## 💰 Cost Optimization

- **Serverless**: Pay only for what you use
- **ARM64 Architecture**: Better price/performance ratio
- **DynamoDB On-Demand**: Scales to zero when not in use
- **Lambda Provisioned Concurrency**: Not used to minimize costs
- **S3 Development Settings**: Auto-delete enabled (remove for production)

## 🧹 Cleanup

To remove all resources and avoid ongoing charges:

```bash
cdk destroy
```

⚠️ **Note**: This will permanently delete all uploaded images and data.

## 📁 Project Structure

```
src/
├── bin/                          # CDK app entry point
├── lib/
│   ├── stacks/                   # CDK stack definition
│   └── constructs/               # Custom constructs (Sharp layer)
└── lambda-functions/             # Lambda function code
    ├── generate-presigned-url/
    ├── handle-s3-events/
    ├── process-image/
    ├── get-status/
    └── get-image-data/
scripts/
└── test-pipeline.js              # End-to-end test
```

---

**Built with AWS CDK v2, TypeScript, and Sharp image processing** 🚀
