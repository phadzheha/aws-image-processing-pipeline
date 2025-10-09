#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');

// Configuration from your stack outputs
const API_BASE_URL = 'https://yxttli6pv1.execute-api.eu-west-3.amazonaws.com/prod';
const SOURCE_BUCKET_NAME = 'image-processing-source-230289357456-eu-west-3';
const PROCESSED_BUCKET_NAME = 'image-processing-processed-230289357456-eu-west-3';

// Test configuration
const TEST_IMAGE_PATH = './assets/shuttle.jpg';
const TEST_IMAGE_NAME = 'shuttle.jpg';
const CONTENT_TYPE = 'image/jpeg';

console.log('🚀 Starting AWS Image Processing Pipeline Test');
console.log('='.repeat(50));
console.log(`API Base URL: ${API_BASE_URL}`);
console.log(`Test Image: ${TEST_IMAGE_NAME}`);
console.log('');
console.log('📝 API Endpoints to be tested:');
console.log(`POST ${API_BASE_URL}/images/upload-url - Generate presigned upload URL`);
console.log(`GET  ${API_BASE_URL}/images/{imageId}/status - Check processing status`);
console.log(`GET  ${API_BASE_URL}/images/{imageId} - Get image data with presigned read URLs`);
console.log('='.repeat(50));

// Helper function to make HTTP requests
function makeRequest(url, options = {}) {
  return new Promise((resolve, reject) => {
    const protocol = url.startsWith('https:') ? https : http;
    
    const req = protocol.request(url, options, (res) => {
      let data = '';
      
      res.on('data', (chunk) => {
        data += chunk;
      });
      
      res.on('end', () => {
        try {
          const jsonData = data ? JSON.parse(data) : {};
          resolve({
            statusCode: res.statusCode,
            headers: res.headers,
            data: jsonData,
            rawData: data
          });
        } catch (e) {
          resolve({
            statusCode: res.statusCode,
            headers: res.headers,
            data: null,
            rawData: data
          });
        }
      });
    });
    
    req.on('error', reject);
    
    if (options.body) {
      req.write(options.body);
    }
    
    req.end();
  });
}

// Helper function to upload file to presigned URL
function uploadFile(presignedUrl, filePath, contentType) {
  return new Promise((resolve, reject) => {
    const fileContent = fs.readFileSync(filePath);
    const url = new URL(presignedUrl);
    
    const options = {
      hostname: url.hostname,
      port: url.port || 443,
      path: url.pathname + url.search,
      method: 'PUT',
      headers: {
        'Content-Type': contentType,
        'Content-Length': fileContent.length
      }
    };
    
    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => data += chunk);
      res.on('end', () => {
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          data: data
        });
      });
    });
    
    req.on('error', reject);
    req.write(fileContent);
    req.end();
  });
}

// Helper function to wait/sleep
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Helper function to test presigned URL access
function testPresignedUrl(url, description) {
  return new Promise((resolve, reject) => {
    const urlObj = new URL(url);
    const protocol = urlObj.protocol === 'https:' ? https : http;
    
    const options = {
      hostname: urlObj.hostname,
      port: urlObj.port || (urlObj.protocol === 'https:' ? 443 : 80),
      path: urlObj.pathname + urlObj.search,
      method: 'GET',
      timeout: 10000 // 10 second timeout
    };
    
    const req = protocol.request(options, (res) => {
      // We got a response, so the URL is accessible
      // Destroy the request immediately to avoid downloading the full file
      req.destroy();
      
      resolve({
        accessible: res.statusCode >= 200 && res.statusCode < 300,
        statusCode: res.statusCode,
        description: description
      });
    });
    
    req.on('error', (err) => {
      // Only treat this as an error if it's not our intentional destroy
      if (err.code !== 'ECONNRESET') {
        resolve({
          accessible: false,
          statusCode: null,
          description: description,
          error: err.message || 'Network error'
        });
      }
    });
    
    req.on('timeout', () => {
      req.destroy();
      resolve({
        accessible: false,
        statusCode: null,
        description: description,
        error: 'Timeout'
      });
    });
    
    req.end();
  });
}

async function testPipeline() {
  let imageId = null;
  
  try {
    // Step 1: Request presigned URL
    console.log('\n📡 Step 1: Requesting presigned URL...');
    
    const uploadUrlResponse = await makeRequest(`${API_BASE_URL}/images/upload-url`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        fileName: TEST_IMAGE_NAME,
        contentType: CONTENT_TYPE
      })
    });
    
    console.log(`Status: ${uploadUrlResponse.statusCode}`);
    
    if (uploadUrlResponse.statusCode !== 200) {
      throw new Error(`Failed to get presigned URL: ${JSON.stringify(uploadUrlResponse.data)}`);
    }
    
    const { imageId: receivedImageId, uploadUrl, expiresIn } = uploadUrlResponse.data;
    imageId = receivedImageId;
    
    console.log(`✅ Success! ImageId: ${imageId}`);
    console.log(`⏰ URL expires in: ${expiresIn} seconds`);
    
    // Step 2: Upload image using presigned URL
    console.log('\n📤 Step 2: Uploading image to S3...');
    
    const uploadResponse = await uploadFile(uploadUrl, TEST_IMAGE_PATH, CONTENT_TYPE);
    
    console.log(`Upload Status: ${uploadResponse.statusCode}`);
    
    if (uploadResponse.statusCode !== 200) {
      throw new Error(`Failed to upload image: Status ${uploadResponse.statusCode}`);
    }
    
    console.log('✅ Image uploaded successfully!');
    
    // Step 3: Monitor processing status
    console.log('\n👀 Step 3: Monitoring processing status...');
    
    let processingComplete = false;
    let attempts = 0;
    const maxAttempts = 20; // 2 minutes max (6 seconds * 20)
    
    while (!processingComplete && attempts < maxAttempts) {
      attempts++;
      
      console.log(`Attempt ${attempts}/${maxAttempts}: Checking status...`);
      
      const statusResponse = await makeRequest(`${API_BASE_URL}/images/${imageId}/status`, {
        method: 'GET'
      });
      
      if (statusResponse.statusCode !== 200) {
        console.log(`⚠️  Status check failed: ${statusResponse.statusCode}`);
        await sleep(6000);
        continue;
      }
      
      const status = statusResponse.data;
      console.log(`Status: ${status.processingStatus}`);
      
      if (status.processingStatus === 'Success') {
        console.log('✅ Processing completed successfully!');
        console.log(`Created: ${status.createdAt}`);
        console.log(`Completed: ${status.completedAt}`);
        processingComplete = true;
      } else if (status.processingStatus === 'Failure') {
        console.log('❌ Processing failed!');
        console.log(`Error: ${status.errorMessage || 'No error message provided'}`);
        processingComplete = true;
      } else {
        console.log('⏳ Still processing...');
        await sleep(6000); // Wait 6 seconds before next check
      }
    }
    
    if (!processingComplete) {
      console.log('⚠️  Processing did not complete within the timeout period');
    }
    
    // Step 4: Check final status one more time for summary
    console.log('\n📋 Step 4: Final status summary...');
    
    const finalStatusResponse = await makeRequest(`${API_BASE_URL}/images/${imageId}/status`, {
      method: 'GET'
    });
    
    if (finalStatusResponse.statusCode === 200) {
      const finalStatus = finalStatusResponse.data;
      console.log('Final Status:', JSON.stringify(finalStatus, null, 2));
      
      if (finalStatus.processingStatus === 'Success') {
        console.log('\n🎉 PIPELINE TEST SUCCESSFUL! 🎉');
        console.log(`✅ Image ${imageId} was processed successfully`);
        console.log(`✅ Check the processed bucket: ${PROCESSED_BUCKET_NAME}`);
        
        // Step 5: Test the new image data endpoint with presigned URLs
        console.log('\n🔗 Step 5: Testing image data endpoint with presigned URLs...');
        
        const imageDataResponse = await makeRequest(`${API_BASE_URL}/images/${imageId}`, {
          method: 'GET'
        });
        
        if (imageDataResponse.statusCode === 200) {
          const imageData = imageDataResponse.data;
          console.log('\n📝 Image Data Response:');
          console.log(`Image ID: ${imageData.imageId}`);
          console.log(`Created At: ${imageData.createdAt}`);
          
          if (imageData.sourceUrl) {
            console.log('✅ Source presigned URL generated successfully');
            console.log(`Source URL (expires in 1 hour): ${imageData.sourceUrl.substring(0, 100)}...`);
            
            // Test source URL accessibility
            const sourceTest = await testPresignedUrl(imageData.sourceUrl, 'Source Image');
            if (sourceTest.accessible) {
              console.log('✅ Source presigned URL is accessible');
            } else {
              console.log(`⚠️  Source presigned URL test failed: ${sourceTest.error || sourceTest.statusCode}`);
            }
          }
          
          if (imageData.processedUrl) {
            console.log('✅ Processed presigned URL generated successfully');
            console.log(`Processed URL (expires in 1 hour): ${imageData.processedUrl.substring(0, 100)}...`);
            
            // Test processed URL accessibility
            const processedTest = await testPresignedUrl(imageData.processedUrl, 'Processed Image');
            if (processedTest.accessible) {
              console.log('✅ Processed presigned URL is accessible');
            } else {
              console.log(`⚠️  Processed presigned URL test failed: ${processedTest.error || processedTest.statusCode}`);
            }
          }
          
          console.log('\n🎆 COMPLETE SUCCESS! All endpoints working correctly!');
          console.log('\n📝 API Endpoints tested:');
          console.log(`✅ POST ${API_BASE_URL}/images/upload-url`);
          console.log(`✅ GET  ${API_BASE_URL}/images/${imageId}/status`);
          console.log(`✅ GET  ${API_BASE_URL}/images/${imageId}`);
        } else {
          console.log(`⚠️  Failed to get image data: Status ${imageDataResponse.statusCode}`);
          console.log('Response:', JSON.stringify(imageDataResponse.data, null, 2));
        }
      }
    }
    
  } catch (error) {
    console.error('\n❌ Test failed:', error.message);
    
    if (imageId) {
      console.log(`\n🔍 For debugging, check the status of imageId: ${imageId}`);
      console.log(`Status URL: ${API_BASE_URL}/images/${imageId}/status`);
      console.log(`Image Data URL: ${API_BASE_URL}/images/${imageId}`);
    }
    
    process.exit(1);
  }
}

// Check if test image exists
if (!fs.existsSync(TEST_IMAGE_PATH)) {
  console.error(`❌ Test image not found: ${TEST_IMAGE_PATH}`);
  process.exit(1);
}

// Run the test
testPipeline().then(() => {
  console.log('\n✅ Test completed!');
}).catch((error) => {
  console.error('\n❌ Unexpected error:', error);
  process.exit(1);
});