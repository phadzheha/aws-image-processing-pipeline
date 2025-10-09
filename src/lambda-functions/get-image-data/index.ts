import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { DynamoDBDocumentClient, GetCommand } from '@aws-sdk/lib-dynamodb'
import { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda'
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'

const PROCESSED_BUCKET_NAME = process.env.PROCESSED_BUCKET_NAME!
const SOURCE_BUCKET_NAME = process.env.SOURCE_BUCKET_NAME!
const IMAGES_TABLE_NAME = process.env.IMAGES_TABLE_NAME!
const dynamoClient = new DynamoDBClient({})
const docClient = DynamoDBDocumentClient.from(dynamoClient)
const s3Client = new S3Client({})

interface ImageRecord {
  ImageId: string
  CreatedAt: string
  OriginalObjectKey: string
  ProcessedObjectKey?: string | null
}

interface ImageResponse {
  imageId: string
  createdAt: string
  sourceUrl?: string
  processedUrl?: string
}

const getImage = async (imageId: string): Promise<ImageRecord | null> => {
  try {
    const result = await docClient.send(
      new GetCommand({
        TableName: IMAGES_TABLE_NAME,
        Key: { ImageId: imageId }
      })
    )
    return (result.Item as ImageRecord) || null
  } catch (error) {
    console.error('Error fetching image from DynamoDB:', error)
    throw error
  }
}

const generatePresignedUrl = async (bucketName: string, objectKey: string): Promise<string> => {
  try {
    const command = new GetObjectCommand({
      Bucket: bucketName,
      Key: objectKey
    })

    const presignedUrl = await getSignedUrl(s3Client, command, {
      expiresIn: 3600 // 1 hour
    })

    return presignedUrl
  } catch (error) {
    console.error(`Error generating presigned URL for ${objectKey}:`, error)
    throw error
  }
}

export const handler = async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
  try {
    console.log('Event:', JSON.stringify(event, null, 2))

    if (!event.pathParameters?.imageId) {
      return {
        statusCode: 400,
        headers: {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*'
        },
        body: JSON.stringify({
          error: 'imageId is required in the path'
        })
      }
    }

    const { imageId } = event.pathParameters

    const imageRecord = await getImage(imageId)

    if (!imageRecord) {
      return {
        statusCode: 404,
        headers: {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*'
        },
        body: JSON.stringify({
          error: 'Image not found'
        })
      }
    }

    const response: ImageResponse = {
      imageId: imageRecord.ImageId,
      createdAt: imageRecord.CreatedAt
    }

    if (imageRecord.OriginalObjectKey) {
      response.sourceUrl = await generatePresignedUrl(SOURCE_BUCKET_NAME, imageRecord.OriginalObjectKey)
    }

    if (imageRecord.ProcessedObjectKey) {
      response.processedUrl = await generatePresignedUrl(PROCESSED_BUCKET_NAME, imageRecord.ProcessedObjectKey)
    }

    console.log(`Generated presigned URLs for ImageId: ${imageId}`)

    return {
      statusCode: 200,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*'
      },
      body: JSON.stringify(response)
    }
  } catch (error) {
    console.error('Error:', error)

    return {
      statusCode: 500,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*'
      },
      body: JSON.stringify({
        error: 'Internal server error'
      })
    }
  }
}
